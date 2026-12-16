"""模块、别名及知识点的统一分类规则。"""
from __future__ import annotations

from sqlalchemy import case, func

from app.db.models import Module

UNCLASSIFIED = "未分类"
_ALIASES = {
    "言语理解与表达": Module.YANYU.value,
    "言语": Module.YANYU.value,
    "数量": Module.SHULIANG.value,
    "判断": Module.PANDUAN.value,
    "资料": Module.ZILIAO.value,
    "常识": Module.CHANGSHI.value,
}
_KEYWORDS = {
    Module.PANDUAN: ("图形", "定义", "类比", "逻辑判断", "翻译推理", "真假", "对应关系"),
    Module.YANYU: (
        "逻辑填空", "言语", "片段", "语句", "选词", "阅读", "主旨", "意图", "标题",
        "成语", "词的辨析", "关联关系", "混搭",
    ),
    Module.SHULIANG: ("数量", "数学运算", "工程", "行程", "排列组合", "概率", "几何", "周期", "函数"),
    Module.ZILIAO: ("资料", "增长", "比重", "平均数", "倍数"),
    Module.CHANGSHI: ("常识",),
    Module.SHENLUN: ("归纳概括", "综合分析", "对策", "应用文", "作文", "贯彻执行"),
}


def normalize_module(name: str | None) -> str:
    """库中自定义模块仍可按原名查询，空模块归入未分类。"""
    name = (name or "").strip()
    return _ALIASES.get(name, name or UNCLASSIFIED)


def module_expression(column):
    """查询、聚合与批量诊断对历史记录应用相同的别名规则。"""
    name = func.coalesce(func.nullif(func.trim(column), ""), UNCLASSIFIED)
    return case(_ALIASES, value=name, else_=name)


def infer_module(name: str | None) -> str | None:
    """已知模块名优先于细分知识点中的关键词。"""
    name = normalize_module(name)
    for module in Module:
        if module.value in name:
            return module.value
    for module, keywords in _KEYWORDS.items():
        if any(word in name for word in keywords):
            return module.value
    return None
