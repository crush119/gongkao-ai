// 验证 content.js 的 mergeCaptured 合并逻辑：
// 复现并防止两个真实 bug——
//   1) 16 vs 15：报告先于题目到达时产生幽灵占位记录，导致题数多出。
//   2) 抓不到错题：题目用数字 id 存、对错用 globalId 回填，key 不对齐，
//      is_correct 一直 undefined，「只同步错题」筛出空。
//
// 这里把 content.js 里的合并算法用等价实现复刻，喂入两种到达顺序，
// 断言：题数恰好 = 题目数，且错题的 is_correct === false。

// ---- 复刻 content.js 的核心合并算法（保持等价）----
function questionKey(item) {
  if (item.globalId != null && item.globalId !== "") return "g:" + item.globalId;
  if (item.id != null) return "i:" + item.id;
  return "c:" + (item.content || "");
}

function makeMerger() {
  const capturedMap = new Map();
  const pendingReport = new Map();

  function recomputeCorrectness(item) {
    if (item.correct_answer && item.user_answer) {
      item.is_correct = item.correct_answer === item.user_answer;
    }
  }

  function mergeCaptured(items, answers, correctness, times) {
    times = times || {};
    for (const it of items) {
      if (!it.content) continue;
      const key = questionKey(it);
      const prev = capturedMap.get(key) || {};
      capturedMap.set(key, { ...prev, ...it });
    }
    const stash = (id, patch) => {
      if (id == null || id === "") return;
      const k = String(id);
      pendingReport.set(k, { ...(pendingReport.get(k) || {}), ...patch });
    };
    for (const [id, letters] of Object.entries(answers)) stash(id, { user_answer: letters });
    for (const [id, isCorrect] of Object.entries(correctness)) stash(id, { is_correct: isCorrect });
    for (const [id, seconds] of Object.entries(times)) stash(id, { time_spent: seconds });

    for (const item of capturedMap.values()) {
      const rep =
        (item.globalId != null && pendingReport.get(String(item.globalId))) ||
        (item.id != null && pendingReport.get(String(item.id))) ||
        null;
      if (!rep) continue;
      if (rep.user_answer != null) item.user_answer = rep.user_answer;
      if (rep.is_correct != null) item.is_correct = rep.is_correct;
      if (rep.time_spent != null) item.time_spent = rep.time_spent;
      recomputeCorrectness(item);
    }
  }

  return {
    mergeCaptured,
    list: () => [...capturedMap.values()].filter((q) => q.content),
  };
}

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
  const m = makeMerger();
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
  const m = makeMerger();
  m.mergeCaptured([], {}, buildCorrectness(), buildTimes()); // 报告接口先到
  m.mergeCaptured(questionItems, {}, {}, {});                // 题目接口后到
  const list = m.list();
  check("B 题数=15（报告先到也不产生幽灵）", list.length, 15);
  const wrong = list.filter((q) => q.is_correct === false);
  check("B 错题数=6", wrong.length, 6);
}

// 场景 C：题目与报告在同一份 payload 里一起到
{
  const m = makeMerger();
  m.mergeCaptured(questionItems, {}, buildCorrectness(), buildTimes());
  const list = m.list();
  check("C 题数=15", list.length, 15);
  check("C 错题数=6", list.filter((q) => q.is_correct === false).length, 6);
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
