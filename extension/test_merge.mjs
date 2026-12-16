import createQuestionMerger from "./question-merger.js";

// ---- 构造真实场景数据：15 题，其中 6 道错 ----
const GIDS = [
  "3_1_houmu", "3_1_houn8", "3_1_cptfc", "3_1_ijsl8", "3_1_hov0s",
  "3_1_hov13", "3_1_fad9r", "3_1_houn9", "3_1_houmc", "3_1_cptfi",
  "3_1_cptfh", "3_1_houqb", "3_1_cs40u", "3_1_ijslq", "3_1_gl25i",
];
// 数字 id 与 globalId 对应
const IDS = [
  18643678, 18643688, 13432300, 19526312, 18643996,
  18644003, 16069947, 18643689, 18643660, 13432306,
  13432305, 18643787, 13504542, 19526330, 17467570,
];
// 真实报告里的错题（status=-1）
const WRONG = new Set(["3_1_cptfc", "3_1_ijsl8", "3_1_houqb", "3_1_cs40u", "3_1_ijslq", "3_1_gl25i"]);

// 题目接口输出（含 globalId 与数字 id）
const questionItems = GIDS.map((gid, i) => ({
  id: IDS[i],
  globalId: gid,
  content: `题目${i + 1}`,
  correct_answer: "A",
  source: "fenbi",
}));

// 报告接口输出：correctness 同时用 globalId 与数字 id 双键登记（复刻 extractCorrectness）
function buildCorrectness() {
  const map = {};
  GIDS.forEach((gid, i) => {
    const correct = !WRONG.has(gid);
    map[gid] = correct;
    map[IDS[i]] = correct;
  });
  return map;
}
function buildTimes() {
  const map = {};
  GIDS.forEach((gid, i) => {
    map[gid] = 30 + i;
    map[IDS[i]] = 30 + i;
  });
  return map;
}

let pass = 0, fail = 0;
function check(label, actual, expected) {
  if (actual === expected) pass++;
  else { fail++; console.log(`  FAIL ${label}: got=${JSON.stringify(actual)} want=${JSON.stringify(expected)}`); }
}

// 场景 A：题目先到，报告后到
{
  const m = createQuestionMerger();
  m.mergeCaptured(questionItems, {}, {}, {});           // 题目接口
  m.mergeCaptured([], {}, buildCorrectness(), buildTimes()); // 报告接口
  const list = m.list();
  check("A 题数=15（无幽灵记录）", list.length, 15);
  const wrong = list.filter((q) => q.is_correct === false);
  check("A 错题数=6", wrong.length, 6);
  const cptfc = list.find((q) => q.globalId === "3_1_cptfc");
  check("A cptfc 标记为错", cptfc.is_correct, false);
  check("A cptfc 有用时", cptfc.time_spent, 30 + 2);
}

// 场景 B：报告先到，题目后到（这正是之前产生 16 vs 15 的顺序）
{
  const m = createQuestionMerger();
  m.mergeCaptured([], {}, buildCorrectness(), buildTimes()); // 报告接口先到
  check("B 仅收到报告时题数=0", m.list().length, 0);
  m.mergeCaptured(questionItems, {}, {}, {});                // 题目接口后到
  const list = m.list();
  check("B 题数=15（报告先到也不产生幽灵）", list.length, 15);
  const wrong = list.filter((q) => q.is_correct === false);
  check("B 错题数=6", wrong.length, 6);
}

// 场景 C：题目与报告在同一份 payload 里一起到
{
  const m = createQuestionMerger();
  m.mergeCaptured(questionItems, {}, buildCorrectness(), buildTimes());
  const list = m.list();
  check("C 题数=15", list.length, 15);
  check("C 错题数=6", list.filter((q) => q.is_correct === false).length, 6);
}

// 分批到达、重发及边界值。
{
  const m = createQuestionMerger();
  m.mergeCaptured([{ id: 0, content: "" }], {}, { 0: false }, { 0: 0 });
  check("忽略空题干", m.list().length, 0);
  m.mergeCaptured([{ id: 0, content: "题干", correct_answer: "A" }]);
  check("数字 id 回填 false", m.list()[0].is_correct, false);
  check("保留零秒用时", m.list()[0].time_spent, 0);
  m.mergeCaptured([{ id: 0, content: "更新后" }], { 0: "A" });
  check("重发题目去重", m.list().length, 1);
  check("保留正确答案并按字母重新判断", m.list()[0].is_correct, true);
  check("原有用时仍在", m.list()[0].time_spent, 0);
}

{
  const m = createQuestionMerger();
  m.mergeCaptured([questionItems[0]], {}, { [GIDS[0]]: false, [IDS[0]]: true });
  check("优先匹配 globalId", m.list()[0].is_correct, false);
  check("未修改传入题目", questionItems[0].is_correct, undefined);
  m.mergeCaptured([{ content: "相同题干" }, { content: "相同题干" }]);
  check("无 id 时使用题干去重", m.list().length, 2);
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
