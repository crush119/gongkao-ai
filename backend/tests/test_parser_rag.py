"""解析和本地知识库的离线回归。"""
import pytest

from app.core.config import settings
from app.db.models import Module
from app.services import parser_service, rag_service


@pytest.mark.parametrize("answers", [
    "你的答案：ｆ，g 正确答案：E、Ｇ",
    "参考答案：ｅ、g  我的答案：f，Ｇ",
])
def test_parse_both_answers(answers):
    parsed = parser_service.parse_text("题干\nｅ、甲\nF、乙\ng、丙\n" + answers)
    assert parsed["content"] == "题干"
    assert parsed["options"] == {"E": "甲", "F": "乙", "G": "丙"}
    assert parsed["user_answer"] == "FG"
    assert parsed["correct_answer"] == "EG"
    assert parser_service.answers_match("eg", "Ｅ、ｇ")
    assert not parser_service.answers_match("?", "未答")
    assert parser_service.parse_text("题干\n你的答案：a")["correct_answer"] is None


def test_knowledge_paths_and_aliases():
    for module in Module:
        path = rag_service._resolve_kb_path(module.value)
        assert path.parent.name == "knowledge"
        assert path.is_file() and path.stem == f"kb_{module.name.lower()}"
    assert rag_service._match_module_key("言语理解与表达") == "言语理解"
    assert rag_service._match_module_key("对应关系") == "判断推理"
    assert rag_service._resolve_kb_path(None).name == "knowledge_base.md"


def test_skill_priority_and_configured_limit(monkeypatch):
    retriever = rag_service.RAGRetriever()
    folder = rag_service._resolve_skill_dir("数量关系")
    retriever._skill_cache[folder] = [
        {"name": name, "priority": priority, "triggers": ["独有触发词"],
         "body": "上段\n\n下段", "grams": set()}
        for name, priority in [("普通", 5), ("优先", 1)]
    ]
    monkeypatch.setattr(settings, "RAG_TOP_K", 1)
    hit, = retriever.retrieve("独有触发词", module="数量关系")
    assert hit["title"] == "技能·优先"
    assert retriever.format_context([hit]) == "【技能·优先】\n上段\n\n下段"
    assert len(retriever.retrieve("独有触发词", top_k=2, module="数量关系")) == 2
    monkeypatch.setattr(settings, "RAG_TOP_K", 0)
    assert retriever.retrieve("独有触发词", module="数量关系") == []
