"""Agent 核心服务：对错题进行结构化诊断。

流程：
1. 用 RAG 从本地知识库（按模块）召回相关技巧作为上下文；
2. 拼装 System / User Prompt（支持用户自定义提示词）；
3. 调用 LLM 并解析出结构化 JSON 诊断结果。
"""
from __future__ import annotations

import json
from typing import Any

from app.services.llm_client import llm_client
from app.services.rag_service import rag_retriever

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


# 诊断结果的必需字段，缺失时用空串兜底
_DIAGNOSIS_FIELDS = (
    "module",
    "knowledge_point",
    "error_reason",
    "correct_reasoning",
    "core_concept",
    "shortcut_skills",
    "action_advice",
)


def _normalize(result: dict[str, Any]) -> dict[str, Any]:
    return {field: (result.get(field) or "") for field in _DIAGNOSIS_FIELDS}


def diagnose_question(
    question: dict[str, Any],
    use_rag: bool = True,
    custom_prompt: str = "",
) -> dict[str, Any]:
    """对单道错题生成结构化诊断。

    Args:
        question: 错题信息字典
        use_rag: 是否使用知识库检索
        custom_prompt: 用户自定义的诊断提示词（如博主解题框架）

    返回字典包含 _DIAGNOSIS_FIELDS 中的字段，另加：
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
        rag_context = rag_retriever.build_context(query, top_k=3, module=module)
        rag_hits = len(rag_context.split("\n\n")) if rag_context else 0

    user_prompt = _build_user_prompt(question, rag_context, custom_prompt)

    # 如果用户提供了自定义提示词，追加到 system prompt
    system = SYSTEM_PROMPT
    if custom_prompt:
        system += f"\n\n用户附加了自定义诊断要求，请在保持 JSON 结构的同时，重点按照用户的思路框架进行分析。"

    raw_text = llm_client.chat(system, user_prompt, temperature=0.3, force_json=True)

    from app.services.llm_client import _extract_json

    try:
        parsed = _extract_json(raw_text)
    except Exception:
        parsed = {}

    result = _normalize(parsed)
    result["raw_response"] = raw_text
    result["model_used"] = llm_client.model
    result["rag_hits"] = rag_hits
    return result


MODULE_DIAGNOSE_SYSTEM = """你是一位拥有10年经验的公考（行测与申论）顶级名师，擅长分析学生系统性弱项。
请根据用户提供的「某模块错题摘要」和「该模块完整知识库」，做一份系统性综合诊断。
输出 JSON，结构如下：
{
  "knowledge_gaps": ["知识盲区1", "知识盲区2", ...],
  "error_patterns": ["高频错因模式1（含统计说明）", "高频错因模式2", ...],
  "improvement_plan": ["针对性提升建议1", "针对性提升建议2", ...],
  "weekly_schedule": ["第1天：…", "第2天：…", ..., "第7天：…"],
  "summary": "整体综合分析文字（200-400字，包含进步/退步判断、核心短板定位）"
}

要求：
1. 只输出 JSON，不要输出额外文字或 markdown 代码块。
2. knowledge_gaps：结合知识库内容，找出用户明显没有掌握的知识点或技巧。
3. error_patterns：从错题中归纳高频错因模式（如"审题不清导致主体判断失误"占比40%）。
4. improvement_plan：具体可操作的提升方案（如"每日练习XX专题10题"）。
5. weekly_schedule：给出一周训练计划，精确到每天的内容和题量。
6. summary：综合分析，指出最核心的1-2个薄弱环节和突破方向。
7. 所有字段用中文。"""


def _build_module_diagnose_prompts(
    module: str,
    wrong_questions: list[dict[str, Any]],
    custom_prompt: str = "",
) -> tuple[str, str]:
    """构建模块综合诊断的 system prompt 和 user prompt。供单模型和多模型共用。"""
    from app.services.rag_service import _resolve_kb_path, load_module_skills_text

    # 1. 生成错题摘要：按 knowledge_tag 分组统计
    tag_groups: dict[str, list[dict[str, Any]]] = {}
    for q in wrong_questions:
        tag = q.get("knowledge_tag") or "未分类"
        tag_groups.setdefault(tag, []).append(q)

    summary_lines: list[str] = []
    summary_lines.append(f"模块：{module}")
    summary_lines.append(f"错题总数：{len(wrong_questions)}")
    summary_lines.append("")
    summary_lines.append("按知识点分组统计：")
    for tag, qs in sorted(tag_groups.items(), key=lambda x: -len(x[1])):
        summary_lines.append(f"\n【{tag}】共 {len(qs)} 题")
        for q in qs[:2]:
            content_preview = (q.get("content") or "")[:80]
            user_ans = q.get("user_answer") or "?"
            correct_ans = q.get("correct_answer") or "?"
            summary_lines.append(
                f"  - {content_preview}…  你选{user_ans}，正确{correct_ans}"
            )
        if len(qs) > 2:
            summary_lines.append(f"  - （另有 {len(qs)-2} 题省略）")

    error_summary = "\n".join(summary_lines)

    # 2. 读取该模块完整知识库（主库 + 名师做题思路）
    kb_path = _resolve_kb_path(module)
    kb_content = ""
    if kb_path.exists():
        kb_content = kb_path.read_text(encoding="utf-8")

    teacher_content = load_module_skills_text(module)

    # 3. 组装 user prompt
    parts: list[str] = []
    parts.append("以下是该模块的错题摘要：\n")
    parts.append(error_summary)
    if kb_content:
        parts.append("\n\n以下是该模块的完整知识库：\n")
        parts.append(kb_content)
    if teacher_content:
        parts.append("\n\n以下是该模块的名师做题思路与技巧（请优先参照其中的方法体系与例题）：\n")
        parts.append(teacher_content)
    if custom_prompt:
        parts.append(f"\n\n【用户自定义诊断要求】\n{custom_prompt}")
    parts.append(
        "\n\n⚠️ 重要：无论用户提出了什么自定义要求，你都必须严格按照上面系统提示中的 JSON 结构输出。"
        "只输出一个 JSON 对象，包含 knowledge_gaps、error_patterns、improvement_plan、weekly_schedule、summary 五个字段。"
        "不要输出任何额外的文字、解释或 markdown 代码块。"
    )

    user_prompt = "\n".join(parts)

    system = MODULE_DIAGNOSE_SYSTEM
    if custom_prompt:
        system += (
            "\n\n用户附加了自定义诊断要求，请在保持上述 JSON 结构不变的前提下，"
            "将用户要求的分析思路融入到各字段的内容中。"
            "切记：最终输出必须是且仅是一个合法的 JSON 对象。"
        )

    return system, user_prompt


def diagnose_module(
    module: str,
    wrong_questions: list[dict[str, Any]],
    custom_prompt: str = "",
) -> dict[str, Any]:
    """对一个模块的全部错题做综合诊断（单模型）。"""
    system, user_prompt = _build_module_diagnose_prompts(
        module, wrong_questions, custom_prompt
    )

    raw_text = llm_client.chat(system, user_prompt, temperature=0.4, force_json=True)

    from app.services.llm_client import _extract_json

    try:
        parsed = _extract_json(raw_text)
    except Exception:
        parsed = {}

    return {
        "module": module,
        "total_wrong": len(wrong_questions),
        "knowledge_gaps": parsed.get("knowledge_gaps", []),
        "error_patterns": parsed.get("error_patterns", []),
        "improvement_plan": parsed.get("improvement_plan", []),
        "weekly_schedule": parsed.get("weekly_schedule", []),
        "summary": parsed.get("summary", ""),
        "model_used": llm_client.model,
    }


# ---------- 多模型联合诊断 ----------

MULTI_MODEL_JUDGE_SYSTEM = """你是一位顶级公考教研组组长。
多位 AI 名师已各自对同一模块的错题做了独立分析。
请综合所有分析报告，取各家之长，输出一份最终的综合诊断报告。

规则：
1. knowledge_gaps：合并去重，保留所有被提及的知识盲区，优先保留被多位名师共同指出的。
2. error_patterns：保留被多位名师共同指出的高频错因（标注共识度），独特但有价值的观点也保留。
3. improvement_plan：综合最佳建议，避免重复，具体可操作。
4. weekly_schedule：综合优化出最合理的一周训练计划。
5. summary：写一份 300-500 字的深度综合分析，指出各分析的共识点和独到见解。

输出 JSON 结构：
{
  "knowledge_gaps": [...],
  "error_patterns": [...],
  "improvement_plan": [...],
  "weekly_schedule": [...],
  "summary": "..."
}
只输出 JSON，不要有任何额外文字或 markdown 代码块。"""


def _call_single_model(cfg, system: str, user_prompt: str) -> dict[str, Any]:
    """使用指定模型配置调用 LLM 并解析结果。"""
    from app.services.llm_client import _extract_json

    raw = llm_client.chat_with_config(
        cfg, system, user_prompt, temperature=0.4, force_json=True
    )
    try:
        return _extract_json(raw)
    except Exception:
        return {}


def diagnose_module_multi(
    module: str,
    wrong_questions: list[dict[str, Any]],
    custom_prompt: str = "",
) -> dict[str, Any]:
    """多模型联合诊断：各模型独立分析 → 裁判模型综合。"""
    import concurrent.futures

    from app.services.config_service import get_model_configs_for_llm, get_judge_config
    from app.services.llm_client import _extract_json

    configs = get_model_configs_for_llm()
    if len(configs) < 2:
        # 不足 2 个模型，退化为单模型
        return diagnose_module(module, wrong_questions, custom_prompt)

    judge_cfg = get_judge_config()
    # 所有启用的模型都参与分析（包括裁判模型）
    worker_configs = configs

    # 构建共用 prompt
    system, user_prompt = _build_module_diagnose_prompts(
        module, wrong_questions, custom_prompt
    )

    # 并发调用所有工作模型
    results: dict[str, dict[str, Any]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(worker_configs)) as pool:
        futures = {
            pool.submit(_call_single_model, cfg, system, user_prompt): cfg
            for cfg in worker_configs
        }
        for future in concurrent.futures.as_completed(futures):
            cfg = futures[future]
            try:
                result = future.result()
                results[cfg.name] = {
                    "model_name": cfg.model_name,
                    "config_name": cfg.name,
                    **result,
                }
            except Exception as e:
                results[cfg.name] = {
                    "model_name": cfg.model_name,
                    "config_name": cfg.name,
                    "error": str(e),
                }

    # 筛选成功的结果
    successful = {
        name: r for name, r in results.items() if "error" not in r and r.get("summary")
    }

    if not successful:
        # 所有模型都失败了
        return {
            "module": module,
            "total_wrong": len(wrong_questions),
            "knowledge_gaps": [],
            "error_patterns": [],
            "improvement_plan": [],
            "weekly_schedule": [],
            "summary": "所有模型均调用失败，请检查模型配置。",
            "model_used": None,
            "is_multi_model": True,
            "models_used": [cfg.name for cfg in worker_configs],
            "judge_model": None,
            "individual_results": [
                {
                    "model_name": r.get("model_name", ""),
                    "config_name": r.get("config_name", ""),
                    "knowledge_gaps": r.get("knowledge_gaps", []),
                    "error_patterns": r.get("error_patterns", []),
                    "improvement_plan": r.get("improvement_plan", []),
                    "weekly_schedule": r.get("weekly_schedule", []),
                    "summary": r.get("summary", ""),
                    "error": r.get("error"),
                }
                for r in results.values()
            ],
        }

    if len(successful) == 1:
        # 只有一个成功，直接用它的结果
        only = list(successful.values())[0]
        return {
            "module": module,
            "total_wrong": len(wrong_questions),
            "knowledge_gaps": only.get("knowledge_gaps", []),
            "error_patterns": only.get("error_patterns", []),
            "improvement_plan": only.get("improvement_plan", []),
            "weekly_schedule": only.get("weekly_schedule", []),
            "summary": only.get("summary", ""),
            "model_used": only.get("model_name"),
            "is_multi_model": True,
            "models_used": [cfg.name for cfg in worker_configs],
            "judge_model": None,
            "individual_results": [
                {
                    "model_name": r.get("model_name", ""),
                    "config_name": r.get("config_name", ""),
                    "knowledge_gaps": r.get("knowledge_gaps", []),
                    "error_patterns": r.get("error_patterns", []),
                    "improvement_plan": r.get("improvement_plan", []),
                    "weekly_schedule": r.get("weekly_schedule", []),
                    "summary": r.get("summary", ""),
                    "error": r.get("error"),
                }
                for r in results.values()
            ],
        }

    # 裁判综合阶段
    judge_user_parts = [
        f"以下是 {len(successful)} 位 AI 名师对「{module}」模块的独立诊断报告：\n"
    ]
    for name, r in successful.items():
        # 只传结构化字段给裁判，节省 token
        compact = {
            k: r.get(k, [])
            for k in ("knowledge_gaps", "error_patterns", "improvement_plan",
                       "weekly_schedule", "summary")
        }
        judge_user_parts.append(
            f"【{name}（{r.get('model_name', '')})】\n"
            f"{json.dumps(compact, ensure_ascii=False)}\n"
        )
    judge_user_parts.append("\n请综合以上所有报告，输出最终综合诊断 JSON。")
    judge_user_prompt = "\n".join(judge_user_parts)

    try:
        judge_raw = llm_client.chat_with_config(
            judge_cfg, MULTI_MODEL_JUDGE_SYSTEM, judge_user_prompt,
            temperature=0.3, force_json=True,
        )
        judge_parsed = _extract_json(judge_raw)
    except Exception:
        # 裁判失败，用第一个成功结果兜底
        first = list(successful.values())[0]
        judge_parsed = {
            k: first.get(k, [])
            for k in ("knowledge_gaps", "error_patterns", "improvement_plan",
                       "weekly_schedule", "summary")
        }

    return {
        "module": module,
        "total_wrong": len(wrong_questions),
        "knowledge_gaps": judge_parsed.get("knowledge_gaps", []),
        "error_patterns": judge_parsed.get("error_patterns", []),
        "improvement_plan": judge_parsed.get("improvement_plan", []),
        "weekly_schedule": judge_parsed.get("weekly_schedule", []),
        "summary": judge_parsed.get("summary", ""),
        "model_used": judge_cfg.model_name if judge_cfg else None,
        "is_multi_model": True,
        "models_used": [cfg.name for cfg in worker_configs],
        "judge_model": judge_cfg.name if judge_cfg else None,
        "individual_results": [
            {
                "model_name": r.get("model_name", ""),
                "config_name": r.get("config_name", ""),
                "knowledge_gaps": r.get("knowledge_gaps", []),
                "error_patterns": r.get("error_patterns", []),
                "improvement_plan": r.get("improvement_plan", []),
                "weekly_schedule": r.get("weekly_schedule", []),
                "summary": r.get("summary", ""),
                "error": r.get("error"),
            }
            for r in results.values()
        ],
    }


def summarize_weakness(module_stats: list[dict[str, Any]]) -> dict[str, Any]:
    """基于各模块统计，让 LLM 生成弱项总结与提分建议。"""
    system = (
        "你是一位公考提分规划师。根据用户各模块的做题统计（错题率、平均用时），"
        "找出最需要提升的弱项，并给出一周提分计划。只输出 JSON，结构为："
        '{"weakest_modules": ["模块1","模块2","模块3"], '
        '"summary": "整体诊断", "weekly_plan": ["day1...","day2..."]}'
    )
    user = "各模块统计数据如下（JSON）：\n" + json.dumps(
        module_stats, ensure_ascii=False, indent=2
    )
    try:
        return llm_client.chat_json(system, user, temperature=0.4)
    except Exception:
        return {
            "weakest_modules": [s.get("module") for s in module_stats[:3]],
            "summary": "暂无法生成 AI 总结，请检查 LLM 配置。",
            "weekly_plan": [],
        }
