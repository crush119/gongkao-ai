"""Agent 核心服务：对错题进行结构化诊断。

流程：
1. 用 RAG 从本地知识库（按模块）召回相关技巧作为上下文；
2. 拼装 System / User Prompt（支持用户自定义提示词）；
3. 调用 LLM 并解析出结构化 JSON 诊断结果。
"""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Callable, Optional

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.core.config import settings
from app.services.config_service import EffectiveConfig, ModelConfigForLLM
from app.services.llm_client import _extract_json, llm_client
from app.services.rag_service import _resolve_kb_path, load_module_skills_text, rag_retriever

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = """你是一位拥有10年经验的公考（行测与申论）顶级名师。
请针对用户提供的错题，输出一份 JSON 格式的精准诊断报告。
JSON 结构如下：
{
  "module": "言语理解/数量关系/判断推理/资料分析/常识判断/申论 之一",
  "knowledge_point": "具体的二级/三级知识点",
  "error_reason": "用户做错的深层原因分析（知识盲区/技巧缺失/审题陷阱/计算粗心/超时 等，需详细说明为什么会错）",
  "correct_reasoning": "正确的完整解题思路（从审题→分析→推理→得出答案的全过程，让用户学会正确的思维路径）",
  "core_concept": "该知识点的核心原理、公式或逻辑规则梳理",
  "shortcut_skills": "针对该题型的秒杀技巧、避坑指南或快速解题路径",
  "action_advice": "具体的下一步针对性训练建议（如：在粉笔APP进行XX专项练习20题）"
}

要求：
1. 只输出 JSON，不要输出任何额外解释文字或 markdown 代码块。
2. module 字段必须严格从给定六个模块中选择一个。
3. 若提供了「参考知识库」，请优先依据其中的技巧作答，避免臆造公式。
4. error_reason 要分析用户为何选错，是哪一步出了问题。
5. correct_reasoning 要给出完整的正确解题过程，让用户能复现这道题的正确思路。
6. 所有字段都用中文填写，内容具体、可操作，避免空话套话。"""


def _build_user_prompt(question: dict[str, Any], rag_context: str, custom_prompt: str = "") -> str:
    parts: list[str] = ["以下是用户的一道错题：\n"]

    parts.append(f"【题目】\n{question.get('content', '')}\n")

    options = question.get("options")
    if options:
        if isinstance(options, (dict, list)):
            options = json.dumps(options, ensure_ascii=False, indent=2)
        parts.append(f"【选项】\n{options}\n")

    if question.get("user_answer"):
        parts.append(f"【用户答案】{question['user_answer']}")
    if question.get("correct_answer"):
        parts.append(f"【正确答案】{question['correct_answer']}")
    if question.get("time_spent") is not None:
        parts.append(f"【用时】{question['time_spent']} 秒")
    if question.get("explanation"):
        parts.append(f"\n【原始解析】\n{question['explanation']}")

    if rag_context:
        parts.append(f"\n【参考知识库】\n{rag_context}")

    if custom_prompt:
        parts.append(f"\n【用户自定义诊断要求】\n{custom_prompt}")

    parts.append(
        "\n请依据上述信息输出诊断报告 JSON。只输出 JSON 对象，不要有任何额外文字。"
    )
    return "\n".join(parts)


class InvalidDiagnosisError(ValueError):
    """模型请求成功，但报告不可用。"""


class _Report(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, str_min_length=1)


class _QuestionReport(_Report):
    module: str
    knowledge_point: str
    error_reason: str
    correct_reasoning: str
    core_concept: str
    shortcut_skills: str
    action_advice: str


class _ModuleReport(_Report):
    summary: str
    knowledge_gaps: list[str] = Field(default_factory=list)
    error_patterns: list[str] = Field(default_factory=list)
    improvement_plan: list[str] = Field(default_factory=list)
    weekly_schedule: list[str] = Field(default_factory=list)


class _WeaknessReport(_Report):
    summary: str
    weakest_modules: list[str]
    weekly_plan: list[str]


def _parse_report(raw: str, schema: type[BaseModel]) -> dict[str, Any]:
    """只允许通过校验的报告字段进入存储和响应，模型元数据由调用方添加。"""
    if not isinstance(raw, str) or not raw.strip():
        raise InvalidDiagnosisError("模型没有返回诊断内容，请重试。")
    try:
        return schema.model_validate(_extract_json(raw)).model_dump()
    except (json.JSONDecodeError, ValidationError) as exc:
        raise InvalidDiagnosisError("模型返回的诊断内容不完整或格式有误，请重试。") from exc


async def diagnose_question(
    question: dict[str, Any],
    *,
    cfg: EffectiveConfig,
    use_rag: bool = True,
    custom_prompt: str = "",
) -> dict[str, Any]:
    """对单道错题生成结构化诊断。

    Args:
        question: 错题信息字典
        use_rag: 是否使用知识库检索
        custom_prompt: 用户自定义的诊断提示词（如博主解题框架）

    返回字典包含单题诊断字段，另加：
    - raw_response: 模型原始文本
    - model_used:   使用的模型名
    - rag_hits:     召回的知识片段数
    """
    query = question.get("content", "") or ""
    # 获取模块名以加载对应知识库
    module = question.get("module") or question.get("sub_type") or ""

    rag_context = ""
    rag_hits = 0
    if use_rag and query:
        hits = rag_retriever.retrieve(query, module=module)
        rag_context = rag_retriever.format_context(hits)
        rag_hits = len(hits)

    user_prompt = _build_user_prompt(question, rag_context, custom_prompt)

    # 如果用户提供了自定义提示词，追加到 system prompt
    system = SYSTEM_PROMPT
    if custom_prompt:
        system += "\n\n用户附加了自定义诊断要求，请在保持 JSON 结构的同时，重点按照用户的思路框架进行分析。"

    raw_text = await llm_client.chat(cfg, system, user_prompt, temperature=0.3, force_json=True)

    result = _parse_report(raw_text, _QuestionReport)
    result["raw_response"] = raw_text
    result["model_used"] = cfg.model_name
    result["rag_hits"] = rag_hits
    return result


MODULE_DIAGNOSE_SYSTEM = """你是一位拥有10年经验的公考（行测与申论）顶级名师，擅长分析学生系统性弱项。
请结合错题摘要、已有单题诊断和参考知识，做一份系统性综合诊断。
输出 JSON，结构如下：
{
  "knowledge_gaps": ["知识盲区1", "知识盲区2", ...],
  "error_patterns": ["样题反映的可能错因及依据", ...],
  "improvement_plan": ["针对性提升建议1", "针对性提升建议2", ...],
  "weekly_schedule": ["第1天：…", "第2天：…", ..., "第7天：…"],
  "summary": "基于现有样题的分析、局限和训练重点"
}

要求：
1. 只输出 JSON，不要输出额外文字或 markdown 代码块。
2. knowledge_gaps：结合知识库，指出样题中可能需要复习的知识点或技巧。
3. error_patterns：仅根据展示的样题提出错因假设，说明依据，不能推断未展示题目的错因。
4. improvement_plan：具体可操作的提升方案（如"每日练习XX专题10题"）。
5. weekly_schedule：给出一周训练计划，精确到每天的内容和题量。
6. summary：仅有错题摘要，没有全部作答和时间序列。不得推断正确率、错因占比或进退步趋势。
   只可引用给定的错题数和分组计数，样本不足时明确说明局限。
7. 所有字段用中文。"""


def _clip(text: str, budget: int) -> str:
    # 兼容不同模型的离线估算。对字节级 BPE，UTF-8 字节数是文本 token 数的保守上界。
    return text.encode()[:max(0, budget)].decode(errors="ignore")


def _sample_summary(questions: list[dict[str, Any]], budget: int) -> tuple[str, int]:
    groups: dict[str, list[dict]] = {}
    for question in questions:
        tag = question.get("knowledge_tag") or "未分类"
        groups.setdefault(tag, []).append(question)

    lines = []
    shown = 0
    for tag, group in sorted(groups.items(), key=lambda item: -len(item[1])):
        heading = f"\n【{tag[:48]}】共 {len(group)} 题"
        # 优先展示已有诊断的题目，避免把模型原始响应重新传给模型。
        for q in sorted(group, key=lambda q: not q.get("diagnosis"))[:2]:
            line = (
                f"{heading}\n- {q['content'][:80]} "
                f"你选{(q.get('user_answer') or '?')[:10]}，"
                f"正确{(q.get('correct_answer') or '?')[:10]}"
            )
            prior = q.get("diagnosis") or {}
            for key, label in (("error_reason", "已有错因"), ("action_advice", "训练建议")):
                if prior.get(key):
                    line += f"，{label}：{prior[key][:64]}"
            cost = len(line.encode())
            if cost > budget:
                return "".join(lines), shown
            lines.append(line)
            budget -= cost
            shown += 1
            heading = ""
    return "".join(lines), shown


def _build_module_diagnose_prompts(
    module: str,
    wrong_questions: list[dict[str, Any]],
    custom_prompt: str = "",
) -> tuple[str, str]:
    system = MODULE_DIAGNOSE_SYSTEM
    header = f"模块：{module[:64]}\n错题总数：{len(wrong_questions)}\n"
    # 给样题数量、章节标题和消息边界预留空间。
    budget = settings.MODULE_TOKEN_BUDGET - len((system + header).encode()) - 200
    custom = _clip(f"\n【用户自定义诊断要求】\n{custom_prompt}", budget // 4) if custom_prompt else ""
    budget -= len(custom.encode())
    samples, shown = _sample_summary(wrong_questions, budget * 2 // 3)
    header += f"展示样题数：{shown}（每组最多 2 题，题干最多 80 字）\n"
    remaining = budget - len(samples.encode())
    skills = load_module_skills_text(module)
    kb_path = _resolve_kb_path(module)
    kb = kb_path.read_text(encoding="utf-8") if kb_path.exists() else ""
    reference = _clip("\n【参考知识库】\n" + kb, remaining // 2 if skills else remaining) if kb else ""
    methods = _clip("\n【技能与例题】\n" + skills, remaining - len(reference.encode())) if skills else ""
    return system, header + samples + reference + methods + custom


async def diagnose_module(
    module: str,
    wrong_questions: list[dict[str, Any]],
    custom_prompt: str = "",
    *,
    cfg: EffectiveConfig,
) -> dict[str, Any]:
    """对一个模块的全部错题做综合诊断（单模型）。"""
    system, user_prompt = _build_module_diagnose_prompts(
        module, wrong_questions, custom_prompt
    )

    raw_text = await llm_client.chat(cfg, system, user_prompt, temperature=0.4, force_json=True)

    return {
        "module": module,
        "total_wrong": len(wrong_questions),
        **_parse_report(raw_text, _ModuleReport),
        "model_used": cfg.model_name,
    }


# ---------- 多模型联合诊断 ----------

MULTI_MODEL_JUDGE_SYSTEM = """你是一位顶级公考教研组组长。
多位 AI 名师已各自对同一模块的错题做了独立分析。
请综合所有分析报告，取各家之长，输出一份最终的综合诊断报告。

规则：
1. knowledge_gaps：合并去重，保留所有被提及的知识盲区，优先保留被多位名师共同指出的。
2. error_patterns：说明多个报告共同提出的错因假设及依据，证据不足时应明确说明。
3. improvement_plan：综合最佳建议，避免重复，具体可操作。
4. weekly_schedule：综合优化出最合理的一周训练计划。
5. summary：写一份 300-500 字的深度综合分析，指出各分析的共识点和独到见解。
6. 报告仅基于部分错题样例，不得推断正确率、错因占比或进退步趋势。

输出 JSON 结构：
{
  "knowledge_gaps": [...],
  "error_patterns": [...],
  "improvement_plan": [...],
  "weekly_schedule": [...],
  "summary": "..."
}
只输出 JSON，不要有任何额外文字或 markdown 代码块。"""


async def _call_single_model(cfg: ModelConfigForLLM, system: str, user_prompt: str) -> dict[str, Any]:
    """每个配置保留一条记录，同名配置也可以分别参与综合。"""
    metadata = {"model_name": cfg.model_name, "config_name": cfg.name}
    try:
        raw = await llm_client.chat_with_config(
            cfg, system, user_prompt, temperature=0.4, force_json=True
        )
        return {**metadata, **_parse_report(raw, _ModuleReport)}
    except InvalidDiagnosisError as exc:
        return {**metadata, "error": str(exc)}
    except Exception as exc:
        return {**metadata, "error": f"模型调用失败（{type(exc).__name__}）"}


async def _combine_reports(
    judge: ModelConfigForLLM, module: str, reports: list[dict[str, Any]]
) -> dict[str, Any]:
    if len(reports) > 1:
        intro = f"以下是 {len(reports)} 份「{module[:64]}」模块报告节选，请综合分析并输出 JSON。\n"
        remaining = settings.MODULE_TOKEN_BUDGET - len((MULTI_MODEL_JUDGE_SYSTEM + intro).encode())
        share = max(0, remaining // len(reports) - 1)
        prompt = intro + "\n".join(
            _clip(json.dumps(report, ensure_ascii=False), share) for report in reports
        )
        try:
            raw = await llm_client.chat_with_config(
                judge, MULTI_MODEL_JUDGE_SYSTEM, prompt, temperature=0.3, force_json=True
            )
            return {
                **_parse_report(raw, _ModuleReport),
                "model_used": judge.model_name,
                "judge_model": judge.name,
            }
        except Exception as exc:
            logger.warning("裁判综合失败，沿用首份有效报告（%s）", type(exc).__name__)

    first = reports[0]
    return {
        **_ModuleReport.model_validate(first).model_dump(),
        "model_used": first["model_name"],
        "judge_model": None,
    }


async def diagnose_module_multi(
    module: str,
    wrong_questions: list[dict[str, Any]],
    custom_prompt: str = "",
    *,
    cfg: EffectiveConfig,
    configs: list[ModelConfigForLLM],
    progress: Optional[Callable[[int, int, int], None]] = None,
) -> dict[str, Any]:
    """一次读取配置，并行调用，按配置顺序汇总，避免响应速度决定报告来源。"""
    total = len(configs) if len(configs) >= 2 else 1
    if progress:
        progress(total, 0, 0)
    if len(configs) < 2:
        try:
            result = await diagnose_module(module, wrong_questions, custom_prompt, cfg=cfg)
        except Exception:
            if progress:
                progress(1, 1, 1)
            raise
        if progress:
            progress(1, 1, 0)
        return {**result, "is_multi_model": False}

    system, user_prompt = _build_module_diagnose_prompts(module, wrong_questions, custom_prompt)
    done = failed = 0

    async def run_model(model: ModelConfigForLLM):
        nonlocal done, failed
        report = await _call_single_model(model, system, user_prompt)
        done += 1
        failed += int("error" in report)
        if progress:
            progress(total, done, failed)
        return report

    results = await asyncio.gather(*(run_model(model) for model in configs))

    successful = [r for r in results if "error" not in r]
    if not successful:
        raise InvalidDiagnosisError("所有模型均未生成有效报告，请检查模型配置或重试。")

    judge = next((cfg for cfg in configs if cfg.is_judge), configs[0])
    return {
        "module": module,
        "total_wrong": len(wrong_questions),
        **await _combine_reports(judge, module, successful),
        "is_multi_model": True,
        "models_used": [cfg.name for cfg in configs],
        "individual_results": results,
    }


async def summarize_weakness(
    module_stats: list[dict[str, Any]], *, cfg: EffectiveConfig
) -> dict[str, Any]:
    """基于各模块统计，让 LLM 生成弱项总结与提分建议。"""
    system = (
        "你是一位公考提分规划师。根据用户各模块的做题统计（错题率、平均用时），"
        "avg_time 为 null 表示没有用时数据，不得据此评价答题速度。"
        "找出最需要提升的弱项，并给出一周提分计划。只输出 JSON，结构为："
        '{"weakest_modules": ["模块1","模块2","模块3"], '
        '"summary": "整体诊断", "weekly_plan": ["day1...","day2..."]}'
    )
    user = "各模块统计数据如下（JSON）：\n" + json.dumps(
        module_stats, ensure_ascii=False, indent=2
    )
    try:
        data = await llm_client.chat_json(cfg, system, user, temperature=0.4)
        return _WeaknessReport.model_validate(data).model_dump()
    except Exception:
        return {
            "weakest_modules": [s.get("module") for s in module_stats[:3]],
            "summary": "暂无法生成 AI 总结，请检查 LLM 配置。",
            "weekly_plan": [],
        }
