"""解析服务：把各种来源的原始输入规整为标准错题字典。

支持三种来源：
- manual: 用户手动粘贴的纯文本，尽力用启发式规则拆出题干/选项/答案；
- fenbi:  Chrome 插件从粉笔网抓取的结构化 JSON；
- ocr:    图片经 OCR 得到的文本，复用 manual 的文本解析。
"""
from __future__ import annotations

import json
import re
from typing import Any, Optional

# 选项行形如 "A. xxx" / "A、xxx" / "A) xxx" / "A．xxx"
_OPTION_RE = re.compile(r"^\s*([A-DＡ-Ｄ])\s*[\.、\)．：:]\s*(.+)$")
# 正确答案行
_ANSWER_RE = re.compile(r"(?:正确答案|答案|参考答案)\s*[:：]?\s*([A-DＡ-Ｄ][A-DＡ-Ｄ、,\s]*)")
_USER_ANSWER_RE = re.compile(r"(?:你的答案|我的答案|用户答案)\s*[:：]?\s*([A-DＡ-Ｄ][A-DＡ-Ｄ、,\s]*)")


def _fullwidth_to_half(ch: str) -> str:
    """把全角字母 Ａ-Ｄ 归一化为半角 A-D。"""
    return {"Ａ": "A", "Ｂ": "B", "Ｃ": "C", "Ｄ": "D"}.get(ch, ch)


def parse_text(text: str) -> dict[str, Any]:
    """从一段纯文本里尽力解析出题干、选项、答案。

    解析失败的字段留空，题干至少会保留原始文本，保证不丢数据。
    """
    lines = [ln.rstrip() for ln in text.strip().splitlines()]

    content_lines: list[str] = []
    options: dict[str, str] = {}
    correct_answer: Optional[str] = None
    user_answer: Optional[str] = None
    explanation_lines: list[str] = []
    in_explanation = False

    for line in lines:
        stripped = line.strip()
        if not stripped:
            continue

        # 解析区块
        if re.match(r"^\s*(解析|解答|分析)\s*[:：]?", stripped):
            in_explanation = True
            cleaned = re.sub(r"^\s*(解析|解答|分析)\s*[:：]?\s*", "", stripped)
            if cleaned:
                explanation_lines.append(cleaned)
            continue
        if in_explanation:
            explanation_lines.append(stripped)
            continue

        # 答案
        ans_m = _ANSWER_RE.search(stripped)
        usr_m = _USER_ANSWER_RE.search(stripped)
        if usr_m:
            user_answer = _clean_answer(usr_m.group(1))
            continue
        if ans_m:
            correct_answer = _clean_answer(ans_m.group(1))
            continue

        # 选项
        opt_m = _OPTION_RE.match(stripped)
        if opt_m:
            key = _fullwidth_to_half(opt_m.group(1))
            options[key] = opt_m.group(2).strip()
            continue

        content_lines.append(stripped)

    return {
        "content": "\n".join(content_lines).strip() or text.strip(),
        "options": options or None,
        "correct_answer": correct_answer,
        "user_answer": user_answer,
        "explanation": "\n".join(explanation_lines).strip() or None,
        "source": "manual",
    }


def _clean_answer(raw: str) -> str:
    """把答案字符串里的分隔符去掉，统一为大写半角，如 'A、C' -> 'AC'。"""
    chars = [
        _fullwidth_to_half(c) for c in raw if _fullwidth_to_half(c) in "ABCD"
    ]
    return "".join(chars)


def normalize_fenbi(raw: dict[str, Any]) -> dict[str, Any]:
    """把粉笔插件抓取的一条记录规整为标准错题字典。

    插件端字段命名可能有差异，这里对常见别名做兼容。
    """
    def pick(*keys: str) -> Any:
        for k in keys:
            if k in raw and raw[k] not in (None, ""):
                return raw[k]
        return None

    options = pick("options", "accessories", "choices")
    if isinstance(options, (list, dict)):
        options = json.dumps(options, ensure_ascii=False)

    correct = pick("correct_answer", "correctAnswer", "answer")
    user_ans = pick("user_answer", "userAnswer", "myAnswer")

    time_spent = pick("time_spent", "timeSpent", "time")
    try:
        time_spent = int(time_spent) if time_spent is not None else None
    except (ValueError, TypeError):
        time_spent = None

    correct_str = str(correct) if correct is not None else None
    user_str = str(user_ans) if user_ans is not None else None

    # 解析文本：把题目出处 origin 附到解析末尾，便于溯源
    explanation = pick("explanation", "solution", "analysis")
    origin = pick("origin", "source_text", "sourceName")
    if origin:
        explanation = f"{explanation}\n\n【题目出处】{origin}" if explanation else f"【题目出处】{origin}"

    # 对错判定：插件端可能已算好（拿到了「你的答案」），优先信任；
    # 否则用正确答案与用户答案现场比对。
    raw_is_correct = raw.get("is_correct")
    if isinstance(raw_is_correct, bool):
        is_correct = raw_is_correct
    else:
        is_correct = _is_correct(correct_str, user_str)

    return {
        "content": str(pick("content", "text", "material") or "").strip(),
        "options": options,
        "correct_answer": correct_str,
        "user_answer": user_str,
        "explanation": explanation,
        "time_spent": time_spent,
        "module": pick("module", "category", "categoryName"),
        # 粉笔直接给出的知识点（细分题型 + keypoints），存入标签，省一次 LLM 猜测
        "knowledge_tag": pick("keypoints", "knowledge_tag", "knowledgePoint"),
        "source": "fenbi",
        "is_correct": is_correct,
    }


def _is_correct(correct: Optional[str], user: Optional[str]) -> bool:
    if not correct or not user:
        return False
    return _clean_answer(correct) == _clean_answer(user)
