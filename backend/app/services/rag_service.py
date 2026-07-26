"""轻量级 RAG 检索服务。

MVP 阶段不引入向量数据库，改用基于关键词 / 字符 n-gram 的相似度检索，
把本地 Markdown 知识库切成片段，按与查询文本的重合度召回 top-k。
这样零依赖、离线可用，后续可平滑替换为 ChromaDB / FAISS。

召回来源分三层，按模块自动选择：
1. 主知识库 kb_<module>.md —— 基础概念、公式（始终参与召回）。
2. 技能包 skills/<module>/*.md —— 细颗粒技能单元，带 triggers 触发词，
   命中触发词给强加权，短题干也能精准召回（优先，存在即用）。
3. 旧版名师文件 kb_<module>_teachers.md —— 当模块没有技能包目录时的回退。

模块 → 主知识库文件映射：
- 言语理解 → kb_yanyu.md
- 数量关系 → kb_shuliang.md
- 判断推理 → kb_panduan.md
- 资料分析 → kb_ziliao.md
- 常识判断 → kb_changshi.md
- 申论     → kb_shenlun.md
"""
from __future__ import annotations

import re
from pathlib import Path

_KB_DIR = Path(__file__).parent
_SKILLS_DIR = _KB_DIR / "skills"

# 模块名 → 知识库文件名 映射
_MODULE_KB_MAP: dict[str, str] = {
    "言语理解": "kb_yanyu.md",
    "言语理解与表达": "kb_yanyu.md",
    "数量关系": "kb_shuliang.md",
    "判断推理": "kb_panduan.md",
    "资料分析": "kb_ziliao.md",
    "常识判断": "kb_changshi.md",
    "申论": "kb_shenlun.md",
}

# 模块名 → 旧版名师做题思路文件 映射（仅当模块无技能包目录时作为回退）
_MODULE_TEACHER_MAP: dict[str, str] = {
    "数量关系": "kb_shuliang_teachers.md",
    "判断推理": "kb_panduan_teachers.md",
    "资料分析": "kb_ziliao_teachers.md",
}

# 保留旧的通用知识库路径作为回退
_KB_FALLBACK = _KB_DIR / "knowledge_base.md"

# 打分权重
_MAIN_KB_WEIGHT = 1.0      # 主知识库片段权重
_TEACHER_WEIGHT = 1.15     # 旧版名师片段权重
_SKILL_BODY_WEIGHT = 1.0   # 技能包正文 bigram 权重
_SKILL_TRIGGER_BONUS = 0.15  # 技能包每命中一个触发词的加分（强信号）


def _split_sections(text: str) -> list[tuple[str, str]]:
    """按 Markdown 二/三级标题切分为 (标题, 正文) 片段。"""
    sections: list[tuple[str, str]] = []
    current_title = "通用"
    current_lines: list[str] = []

    for line in text.splitlines():
        if line.startswith("### ") or line.startswith("## "):
            if current_lines:
                sections.append((current_title, "\n".join(current_lines).strip()))
                current_lines = []
            current_title = line.lstrip("#").strip()
        else:
            current_lines.append(line)

    if current_lines:
        sections.append((current_title, "\n".join(current_lines).strip()))

    # 过滤空片段
    return [(t, b) for t, b in sections if b]


def _char_bigrams(text: str) -> set[str]:
    """中文按字符 bigram 建索引，兼顾英文单词。"""
    text = re.sub(r"\s+", "", text)
    if len(text) < 2:
        return {text} if text else set()
    return {text[i : i + 2] for i in range(len(text) - 1)}


def _parse_frontmatter(text: str) -> tuple[dict[str, object], str]:
    """极简 YAML frontmatter 解析器（不引入 pyyaml 依赖）。

    仅支持技能文件用到的两种值：标量字符串、单行内联列表 `[a, b, c]`。
    返回 (元数据字典, 去掉 frontmatter 后的正文)。
    """
    if not text.startswith("---"):
        return {}, text

    # 找到关闭的 --- 行
    end = text.find("\n---", 3)
    if end == -1:
        return {}, text

    fm_block = text[3:end].strip()
    body = text[end + 4 :].lstrip("\n")

    meta: dict[str, object] = {}
    for line in fm_block.splitlines():
        if ":" not in line:
            continue
        key, _, val = line.partition(":")
        key = key.strip()
        val = val.strip()
        if not key:
            continue
        if val.startswith("[") and val.endswith("]"):
            items = [x.strip() for x in val[1:-1].split(",") if x.strip()]
            meta[key] = items
        else:
            meta[key] = val
    return meta, body


def _resolve_kb_path(module: str | None) -> Path:
    """根据模块名决定加载哪个知识库文件。"""
    if module:
        # 尝试精确匹配
        filename = _MODULE_KB_MAP.get(module)
        if not filename:
            # 模糊匹配：模块名包含关键词
            module_lower = module.lower()
            for key, val in _MODULE_KB_MAP.items():
                if key in module_lower or module_lower in key:
                    filename = val
                    break
        if filename:
            path = _KB_DIR / filename
            if path.exists():
                return path
    # 回退到通用知识库
    return _KB_FALLBACK


def _match_module_key(module: str | None) -> str | None:
    """把传入的模块名归一到 _MODULE_KB_MAP 的标准键（支持模糊匹配）。"""
    if not module:
        return None
    if module in _MODULE_KB_MAP:
        return module
    module_lower = module.lower()
    for key in _MODULE_KB_MAP:
        if key in module_lower or module_lower in key:
            return key
    return None


def _resolve_skill_dir(module: str | None) -> Path | None:
    """根据模块名返回对应的技能包目录（若存在）。"""
    key = _match_module_key(module)
    if not key:
        return None
    # 技能目录名与标准模块键一致；言语等别名归一到同一键
    d = _SKILLS_DIR / key
    return d if d.is_dir() else None


def _resolve_teacher_path(module: str | None) -> Path | None:
    """根据模块名返回旧版名师文件（若存在）。仅在无技能包时使用。"""
    key = _match_module_key(module)
    if not key:
        return None
    filename = _MODULE_TEACHER_MAP.get(key)
    if not filename:
        return None
    path = _KB_DIR / filename
    return path if path.exists() else None


class RAGRetriever:
    """基于字符 bigram 重合度的简单检索器，支持技能包 + 触发词加权。"""

    def __init__(self) -> None:
        # 缓存: kb_path -> (sections, section_grams)
        self._cache: dict[Path, tuple[list[tuple[str, str]], list[set[str]]]] = {}
        # 技能包缓存: skill_dir -> list[skill unit dict]
        self._skill_cache: dict[Path, list[dict[str, object]]] = {}

    def _load_kb(self, kb_path: Path) -> tuple[list[tuple[str, str]], list[set[str]]]:
        """加载并缓存指定知识库文件。"""
        if kb_path in self._cache:
            return self._cache[kb_path]

        sections: list[tuple[str, str]] = []
        section_grams: list[set[str]] = []

        if kb_path.exists():
            raw = kb_path.read_text(encoding="utf-8")
            sections = _split_sections(raw)
            section_grams = [
                _char_bigrams(title + body) for title, body in sections
            ]

        self._cache[kb_path] = (sections, section_grams)
        return sections, section_grams

    def _load_skill_pack(self, skill_dir: Path) -> list[dict[str, object]]:
        """加载并缓存一个模块的技能包目录，返回技能单元列表。

        每个技能单元: {name, triggers(list), body, grams(set), priority(int)}
        """
        if skill_dir in self._skill_cache:
            return self._skill_cache[skill_dir]

        units: list[dict[str, object]] = []
        for md_file in sorted(skill_dir.glob("*.md")):
            raw = md_file.read_text(encoding="utf-8")
            meta, body = _parse_frontmatter(raw)
            name = str(meta.get("skill") or md_file.stem)
            triggers = meta.get("triggers") or []
            if not isinstance(triggers, list):
                triggers = []
            try:
                priority = int(str(meta.get("priority", "5")))
            except (ValueError, TypeError):
                priority = 5
            # 正文 + 触发词一起建 bigram，正文命中也能召回
            grams = _char_bigrams(body + "".join(str(t) for t in triggers))
            units.append(
                {
                    "name": name,
                    "triggers": [str(t) for t in triggers],
                    "body": body.strip(),
                    "grams": grams,
                    "priority": priority,
                }
            )

        self._skill_cache[skill_dir] = units
        return units

    def _score_main_kb(
        self, q_grams: set[str], module: str | None
    ) -> list[tuple[float, str, str, str]]:
        """对主知识库打分。返回 [(score, tag, title, body), ...]。"""
        kb_path = _resolve_kb_path(module)
        sections, section_grams = self._load_kb(kb_path)
        out: list[tuple[float, str, str, str]] = []
        for idx, grams in enumerate(section_grams):
            if not grams:
                continue
            overlap = len(q_grams & grams)
            if overlap == 0:
                continue
            score = 2 * overlap / (len(q_grams) + len(grams)) * _MAIN_KB_WEIGHT
            title, body = sections[idx]
            out.append((score, "知识库", title, body))
        return out

    def _score_skill_pack(
        self, query: str, q_grams: set[str], skill_dir: Path
    ) -> list[tuple[float, str, str, str]]:
        """对技能包打分：正文 bigram + 触发词命中加权。"""
        units = self._load_skill_pack(skill_dir)
        out: list[tuple[float, str, str, str]] = []
        for unit in units:
            grams: set[str] = unit["grams"]  # type: ignore[assignment]
            body_score = 0.0
            if grams:
                overlap = len(q_grams & grams)
                if overlap:
                    body_score = 2 * overlap / (len(q_grams) + len(grams))
            # 触发词命中：触发词作为子串出现在题干中即算命中（强信号）
            trigger_hits = sum(
                1 for t in unit["triggers"] if t and t in query  # type: ignore[operator]
            )
            trigger_score = trigger_hits * _SKILL_TRIGGER_BONUS
            score = body_score * _SKILL_BODY_WEIGHT + trigger_score
            if score <= 0:
                continue
            out.append((score, "技能", str(unit["name"]), str(unit["body"])))
        return out

    def _score_teacher(
        self, q_grams: set[str], teacher_path: Path
    ) -> list[tuple[float, str, str, str]]:
        """对旧版名师文件打分（回退路径）。"""
        sections, section_grams = self._load_kb(teacher_path)
        out: list[tuple[float, str, str, str]] = []
        for idx, grams in enumerate(section_grams):
            if not grams:
                continue
            overlap = len(q_grams & grams)
            if overlap == 0:
                continue
            score = 2 * overlap / (len(q_grams) + len(grams)) * _TEACHER_WEIGHT
            title, body = sections[idx]
            out.append((score, "名师", title, body))
        return out

    def retrieve(
        self, query: str, top_k: int = 3, module: str | None = None
    ) -> list[dict[str, str]]:
        """返回与查询最相关的 top_k 个知识片段。

        召回主知识库 + 技能包（存在则用，否则回退旧版名师文件）。

        Args:
            query: 查询文本（通常是题目内容）
            top_k: 返回的最大片段数
            module: 模块名，用于选择对应的知识库
        """
        q_grams = _char_bigrams(query)
        if not q_grams:
            return []

        scored: list[tuple[float, str, str, str]] = []
        # 1. 主知识库始终参与
        scored.extend(self._score_main_kb(q_grams, module))

        # 2. 技能包优先；无技能包时回退旧版名师文件
        skill_dir = _resolve_skill_dir(module)
        if skill_dir is not None:
            scored.extend(self._score_skill_pack(query, q_grams, skill_dir))
        else:
            teacher_path = _resolve_teacher_path(module)
            if teacher_path is not None:
                scored.extend(self._score_teacher(q_grams, teacher_path))

        if not scored:
            return []

        scored.sort(key=lambda x: x[0], reverse=True)
        results = []
        for score, tag, title, body in scored[:top_k]:
            results.append(
                {"title": f"{tag}·{title}", "content": body, "score": f"{score:.3f}"}
            )
        return results

    def build_context(
        self, query: str, top_k: int = 3, module: str | None = None
    ) -> str:
        """把召回的片段拼成一段可注入 Prompt 的上下文字符串。"""
        hits = self.retrieve(query, top_k=top_k, module=module)
        if not hits:
            return ""
        blocks = [f"【{h['title']}】\n{h['content']}" for h in hits]
        return "\n\n".join(blocks)


def load_module_skills_text(module: str | None) -> str:
    """加载一个模块的全部技能单元，拼成完整文本（供模块级综合诊断使用）。

    优先用技能包目录；若无技能包，回退到旧版名师文件全文；再无则空串。
    """
    skill_dir = _resolve_skill_dir(module)
    if skill_dir is not None:
        units = rag_retriever._load_skill_pack(skill_dir)
        if units:
            # _module.md 解析后 name 取自 frontmatter 的 skill 或文件名；排在最前
            def _sort_key(u: dict[str, object]) -> tuple[int, int, str]:
                is_module = 0 if str(u["name"]) in ("_module", "模块总纲") else 1
                return (is_module, int(u["priority"]), str(u["name"]))  # type: ignore[arg-type]

            blocks = [
                f"### {u['name']}\n{u['body']}"
                for u in sorted(units, key=_sort_key)
            ]
            return "\n\n".join(blocks)

    teacher_path = _resolve_teacher_path(module)
    if teacher_path is not None and teacher_path.exists():
        return teacher_path.read_text(encoding="utf-8")
    return ""


rag_retriever = RAGRetriever()
