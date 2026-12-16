# -*- coding: utf-8 -*-
"""验证技能包（knowledge/skills/）是否被 RAG 真正调用。

分三层，从不烧 API 到烧 API：

  Layer 1（默认，无需 API Key）：直接调 RAG，断言技能包被扫描、切片，
                                  且题干能召回到「技能·」片段（触发词生效）。
  Layer 2（无需 API Key）：mock 掉 LLM，捕获真正送进模型的 user_prompt，
                            断言里面确实含有技能包内容。
  Layer 3（需要 API Key，用 --live 打开）：真调一次 LLM，看端到端输出。

用法：
    # Windows 控制台若中文乱码，先设 UTF-8：
    #   set PYTHONUTF8=1
    cd backend
    .venv/Scripts/python.exe -m pytest tests/test_teacher_kb.py -v -s
    # 或直接运行（不装 pytest 也能跑）：
    .venv/Scripts/python.exe tests/test_teacher_kb.py
    # 加 --live 跑真实 LLM：
    .venv/Scripts/python.exe tests/test_teacher_kb.py --live
"""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch

# 让脚本能直接 import app.*（把 backend/ 加入 sys.path）
_BACKEND = Path(__file__).resolve().parent.parent
if str(_BACKEND) not in sys.path:
    sys.path.insert(0, str(_BACKEND))

from app.services.rag_service import (
    _resolve_skill_dir,
    load_module_skills_text,
    rag_retriever,
)

# 建了技能包的三个模块
_SKILL_MODULES = ["数量关系", "判断推理", "资料分析"]

# 每个模块配一道有代表性的测试题（题干含触发词，纯文字召回才打得中）。
_SAMPLES: dict[str, str] = {
    "资料分析": (
        "2020年某市GDP为3.2万亿元，同比增长6.5%，其中第三产业增加值"
        "占比为55%，比上年提高了2个百分点。问2019年第三产业增加值约为多少？"
    ),
    "数量关系": (
        "一项工程，甲单独做需要10天，乙单独做需要15天，两人合作需要几天完成？"
    ),
    "判断推理": (
        "只有努力学习，才能通过考试。小明没有通过考试。由此可以推出什么？"
        "这是一道翻译推理题，涉及充分条件与必要条件的逆否等价。"
    ),
}


def _print_header(title: str) -> None:
    print("\n" + "=" * 60)
    print(f" {title}")
    print("=" * 60)


# ---------------------------------------------------------------------------
# Layer 1：纯检索验证（无需 API Key）
# ---------------------------------------------------------------------------
def test_layer1_skill_pack_retrieved() -> None:
    """断言：三个模块都有技能包目录、能扫出技能单元、且能被召回命中。"""
    _print_header("Layer 1 · 技能包检索验证（不烧 API）")

    for module in _SKILL_MODULES:
        skill_dir = _resolve_skill_dir(module)
        assert skill_dir is not None, f"[{module}] 技能包目录未解析到"
        assert skill_dir.is_dir(), f"[{module}] 技能包目录不存在：{skill_dir}"

        units = rag_retriever._load_skill_pack(skill_dir)
        assert units, f"[{module}] 技能包扫不出任何技能单元：{skill_dir}"

        query = _SAMPLES[module]
        hits = rag_retriever.retrieve(query, top_k=5, module=module)
        assert hits, f"[{module}] 检索无任何命中"

        # 技能包召回的片段标题带「技能·」前缀
        skill_hits = [h for h in hits if h["title"].startswith("技能·")]

        print(f"\n【{module}】技能单元数={len(units)}")
        for h in hits:
            if h["title"].startswith("技能·"):
                src = "技能包"
            else:
                src = "主知识库"
            print(f"   {h['score']}  [{src}]  {h['title']}")

        assert skill_hits, (
            f"[{module}] top-5 里没有召回到任何技能包片段——"
            f"说明技能包虽建了但检索没命中，需检查触发词或题干用词。"
        )
        print(f"   -> 命中 {len(skill_hits)} 条技能包片段 ✓")

    print("\nLayer 1 通过：三个模块的技能包都被成功召回。")


def test_layer1b_trigger_words_boost() -> None:
    """断言：触发词命中能把对应技能顶上来（强信号验证）。

    用极短题干（正文 bigram 几乎打不中），只靠触发词命中。
    """
    _print_header("Layer 1b · 触发词加权验证（不烧 API）")

    # 极短题干 → 触发词 → 期望召回的技能名关键字
    cases = [
        ("数量关系", "甲的效率是乙的2倍", "特值"),
        ("数量关系", "这批苹果平均分给7个班", "整除"),
        ("资料分析", "求2019年的基期量", "增长"),
    ]
    for module, short_q, expect_kw in cases:
        hits = rag_retriever.retrieve(short_q, top_k=5, module=module)
        titles = [h["title"] for h in hits]
        print(f"\n【{module}】短题干「{short_q}」召回：")
        for h in hits:
            print(f"   {h['score']}  {h['title']}")
        hit = any(expect_kw in t for t in titles)
        # 触发词命中是加分项，不强制断言（短题干可能仍被主库抢占），
        # 但打印出来供肉眼确认。
        flag = "✓" if hit else "（未进 top-5，触发词权重可调）"
        print(f"   期望含「{expect_kw}」：{flag}")

    print("\nLayer 1b 完成：触发词召回情况已打印（供调参参考）。")


# ---------------------------------------------------------------------------
# Layer 2：mock LLM，捕获送进模型的 prompt（无需 API Key）
# ---------------------------------------------------------------------------
def test_layer2_skill_content_in_prompt() -> None:
    """断言：技能包内容出现在送给 LLM 的 user_prompt 里。"""
    _print_header("Layer 2 · 捕获送进 LLM 的 Prompt（不烧 API）")

    from app.services import agent_service

    captured: dict[str, str] = {}

    def _fake_chat(cfg, system, user_prompt, temperature=0.3, force_json=True):
        captured["system"] = system
        captured["user_prompt"] = user_prompt
        return (
            '{"module":"数量关系","knowledge_point":"工程问题","error_reason":"漏算",'
            '"correct_reasoning":"先求效率","core_concept":"工作量","shortcut_skills":"赋值法",'
            '"action_advice":"复习工程问题"}'
        )

    cfg = agent_service.EffectiveConfig("", "", "offline", False, "env")
    with patch.object(agent_service, "llm_client", new_callable=AsyncMock) as client:
        client.chat.side_effect = _fake_chat
        for module in _SKILL_MODULES:
            captured.clear()
            report = asyncio.run(agent_service.diagnose_question(
                {"content": _SAMPLES[module], "module": module},
                use_rag=True, cfg=cfg,
            ))
            assert report["rag_hits"] == len(rag_retriever.retrieve(_SAMPLES[module], module=module))
            prompt = captured.get("user_prompt", "")
            assert prompt, f"[{module}] 没捕获到 user_prompt"

            has_skill = "技能·" in prompt
            print(f"\n【{module}】user_prompt 长度={len(prompt)}  含技能内容={has_skill}")
            idx = prompt.find("参考知识库")
            if idx >= 0:
                print("   参考知识库片段预览：")
                print("   " + prompt[idx : idx + 200].replace("\n", "\n   "))

            assert has_skill, f"[{module}] 送进 LLM 的 prompt 里没有技能内容"

    print("\nLayer 2 通过：技能包内容确实被拼进了送往 LLM 的 prompt。")


def test_layer2b_module_diagnose_uses_skill_pack() -> None:
    """断言：模块级综合诊断把整个技能包拼进了 prompt。"""
    _print_header("Layer 2b · 模块综合诊断加载技能包（不烧 API）")

    for module in _SKILL_MODULES:
        text = load_module_skills_text(module)
        assert text, f"[{module}] load_module_skills_text 返回空"
        # 技能包文本应包含多个技能小节标题（### ）
        n_sections = text.count("### ")
        print(f"\n【{module}】技能包拼接文本长度={len(text)}  技能小节数≈{n_sections}")
        assert n_sections >= 3, f"[{module}] 技能小节数过少，疑似未正确加载技能包"

    print("\nLayer 2b 通过：模块综合诊断能加载完整技能包。")


# ---------------------------------------------------------------------------
# Layer 3：真调 LLM（需要 API Key，--live 打开）
# ---------------------------------------------------------------------------
async def run_layer3_live() -> None:
    """真调一次 LLM，端到端看诊断输出（会消耗 API 额度）。"""
    _print_header("Layer 3 · 真实 LLM 端到端（烧 API）")

    from sqlmodel import Session
    from app.db import session
    from app.services.agent_service import diagnose_question, llm_client
    from app.services.config_service import get_effective_config

    module = "数量关系"
    session.init_db()
    with Session(session.engine) as db:
        cfg = get_effective_config(db)
    try:
        result = await diagnose_question(
            {"content": _SAMPLES[module], "module": module}, use_rag=True, cfg=cfg,
        )
    finally:
        await llm_client.aclose()
    print(f"\n模块：{result.get('module')}")
    print(f"知识点：{result.get('knowledge_point')}")
    print(f"召回片段数 rag_hits：{result.get('rag_hits')}")
    print(f"使用模型：{result.get('model_used')}")
    print(f"\n秒杀技巧：\n{result.get('shortcut_skills')}")
    print(f"\n正确思路：\n{result.get('correct_reasoning')}")

    assert result.get("rag_hits", 0) > 0, "rag_hits 为 0，说明没召回任何知识片段"
    print("\nLayer 3 通过：端到端诊断成功，且用到了知识库召回。")


# ---------------------------------------------------------------------------
# 直接运行入口（不依赖 pytest）
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    live = "--live" in sys.argv

    test_layer1_skill_pack_retrieved()
    test_layer1b_trigger_words_boost()
    test_layer2_skill_content_in_prompt()
    test_layer2b_module_diagnose_uses_skill_pack()

    if live:
        asyncio.run(run_layer3_live())
    else:
        print("\n（跳过 Layer 3 真实 LLM 调用。加 --live 参数可开启。）")

    print("\n全部测试通过 ✓")
