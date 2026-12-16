"use strict";

// 每个页面独立保存题目和报告。报告可能先到，不能单独计作题目。
function createQuestionMerger() {
  const questions = new Map();
  const reports = new Map();

  function questionKey(item) {
    if (item.globalId != null && item.globalId !== "") return "g:" + item.globalId;
    if (item.id != null) return "i:" + item.id;
    return "c:" + item.content;
  }

  function recordField(field, values) {
    for (const [id, value] of Object.entries(values)) {
      if (!id) continue;
      const report = reports.get(id) || {};
      report[field] = value;
      reports.set(id, report);
    }
  }

  function applyReport(item) {
    const report =
      (item.globalId != null && reports.get(String(item.globalId))) ||
      (item.id != null && reports.get(String(item.id)));
    if (!report) return;
    if (report.user_answer != null) item.user_answer = report.user_answer;
    if (report.is_correct != null) item.is_correct = report.is_correct;
    if (report.time_spent != null) item.time_spent = report.time_spent;
    // 沿用原判定顺序：答案齐全时以字母比较结果为准。
    if (item.correct_answer && item.user_answer) {
      item.is_correct = item.correct_answer === item.user_answer;
    }
  }

  function mergeCaptured(items, answers = {}, correctness = {}, times = {}) {
    for (const item of items) {
      if (!item.content) continue;
      const key = questionKey(item);
      questions.set(key, { ...questions.get(key), ...item });
    }
    recordField("user_answer", answers);
    recordField("is_correct", correctness);
    recordField("time_spent", times || {});
    for (const item of questions.values()) applyReport(item);
  }

  return { mergeCaptured, list: () => [...questions.values()] };
}

// Chrome 按 manifest 顺序加载经典脚本，Node 离线测试使用同一实现。
if (typeof module !== "undefined") module.exports = createQuestionMerger;
