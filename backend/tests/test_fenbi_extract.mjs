// 针对粉笔真实样本，验证 content.js 里的纯逻辑函数（答案下标->字母、选项映射、知识点）。
// stripHtml 依赖浏览器 DOM，这里用一个轻量正则版替代，仅供测试。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const sample = JSON.parse(
  readFileSync(join(__dirname, "fenbi_sample.json"), "utf-8")
);

// ---- 从 content.js 复制的纯逻辑（与其保持一致）----
function stripHtml(html) {
  if (!html) return "";
  return String(html)
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeOptions(accessories) {
  if (!Array.isArray(accessories)) return null;
  const opt =
    accessories.find((a) => a && a.type === 101 && Array.isArray(a.options)) ||
    accessories.find((a) => a && Array.isArray(a.options));
  if (!opt) return null;
  const labels = ["A", "B", "C", "D", "E", "F", "G"];
  const map = {};
  opt.options.forEach((o, i) => {
    map[labels[i] || String(i)] = stripHtml(o);
  });
  return map;
}

function choiceToLetters(ans) {
  if (ans == null) return null;
  let raw;
  if (typeof ans === "object") {
    raw = ans.choice ?? ans.userAnswer ?? ans.answer;
    if (raw != null && typeof raw === "object") {
      raw = raw.choice ?? raw.answer ?? raw.userAnswer;
    }
  } else {
    raw = ans;
  }
  if (raw == null || raw === "") return null;
  raw = String(raw);
  const labels = ["A", "B", "C", "D", "E", "F", "G"];
  if (/^[A-Ga-g][A-Ga-g,\s]*$/.test(raw)) {
    return raw.replace(/[,\s]/g, "").toUpperCase();
  }
  return raw
    .split(/[,\s]+/)
    .filter((x) => x !== "")
    .map((n) => labels[Number(n)] ?? "")
    .join("");
}

function unwrap(payload) {
  if (
    payload &&
    typeof payload === "object" &&
    "data" in payload &&
    ("code" in payload || "msg" in payload)
  ) {
    return payload.data || payload;
  }
  return payload;
}

function extractCorrectness(payload) {
  const map = {};
  payload = unwrap(payload);
  if (!payload || typeof payload !== "object") return map;
  const ua = payload.userAnswers;
  if (!ua || typeof ua !== "object") return map;
  for (const [gid, v] of Object.entries(ua)) {
    if (!v || typeof v !== "object") continue;
    if (!("status" in v) && !("scoreRate" in v)) continue;
    const correct =
      v.status === 1 || (typeof v.scoreRate === "number" && v.scoreRate >= 1);
    map[gid] = correct;
    if (v.id != null) map[v.id] = correct;
  }
  return map;
}

function extractAnswers(payload) {
  const map = {};
  payload = unwrap(payload);
  if (!payload || typeof payload !== "object") return map;
  const candidates = [payload.userAnswers, payload.answers, payload.answer];
  const put = (key, choiceLike) => {
    if (key == null) return;
    const letters = choiceToLetters(choiceLike);
    if (letters) map[key] = letters;
  };
  for (const c of candidates) {
    if (!c || typeof c !== "object" || Array.isArray(c)) continue;
    for (const [k, v] of Object.entries(c)) {
      put(k, v);
      if (v && typeof v === "object" && v.id != null) put(v.id, v);
    }
  }
  return map;
}

function extractTimes(payload) {
  const map = {};
  payload = unwrap(payload);
  if (!payload || typeof payload !== "object") return map;
  const ua = payload.userAnswers;
  if (!ua || typeof ua !== "object") return map;
  for (const [gid, v] of Object.entries(ua)) {
    if (!v || typeof v !== "object") continue;
    const t = v.time;
    if (typeof t === "number" && t >= 0) {
      map[gid] = t;
      if (v.id != null) map[v.id] = t;
    }
  }
  return map;
}

function extractKeypoints(keypoints) {
  if (!Array.isArray(keypoints)) return null;
  const names = keypoints
    .map((k) => (typeof k === "string" ? k : k?.name))
    .filter(Boolean);
  return names.length ? names.join("、") : null;
}

function toStandardModule(text) {
  if (!text) return null;
  const rules = [
    [/逻辑填空|言语|片段阅读|语句|选词|病句|阅读理解|主旨|意图|标题|词语/, "言语理解"],
    [/数量|数学运算|工程|行程|排列组合|概率|几何|周期|函数/, "数量关系"],
    [/图形推理|定义判断|类比推理|逻辑判断|判断推理|图形|定义|类比|翻译推理|真假/, "判断推理"],
    [/资料分析|资料|增长|比重|平均数|倍数/, "资料分析"],
    [/常识/, "常识判断"],
    [/申论|归纳概括|综合分析|提出对策|应用文|大作文|贯彻执行/, "申论"],
  ];
  for (const [re, mod] of rules) {
    if (re.test(text)) return mod;
  }
  return null;
}

function extractSubType(exerciseName, q) {
  if (exerciseName) {
    const m = exerciseName.match(/[（(]([^）)]+)[）)]/);
    if (m) return m[1];
    return exerciseName;
  }
  return (q && q.categoryName) || null;
}

function guessModule(exerciseName, q) {
  const subType = extractSubType(exerciseName, q);
  const hint = (subType || "") + " " + ((q && q.source) || "");
  return { module: toStandardModule(hint), subType };
}

// 跨接口合并：题目先到、作答后到，按 id 回填并判对错
function simulateMerge(items, answers) {
  const map = new Map();
  for (const it of items) map.set(String(it.id), { ...it });
  for (const [id, letters] of Object.entries(answers)) {
    const item = map.get(String(id));
    if (item) {
      item.user_answer = letters;
      if (item.correct_answer && item.user_answer) {
        item.is_correct = item.correct_answer === item.user_answer;
      }
    }
  }
  return [...map.values()];
}

// ---- 运行 ----
const exerciseName = sample.name;
let pass = 0;
let fail = 0;
function check(label, actual, expected) {
  const ok = actual === expected;
  if (ok) pass++;
  else {
    fail++;
    console.log(`  FAIL ${label}: got=${JSON.stringify(actual)} want=${JSON.stringify(expected)}`);
  }
}

console.log(`练习名: ${exerciseName}`);
const gm = guessModule(exerciseName, {});
console.log(`细分题型: ${gm.subType} -> 归入模块: ${gm.module}`);
check("细分题型=逻辑填空", gm.subType, "逻辑填空");
check("逻辑填空归入言语理解", gm.module, "言语理解");
console.log(`题目数: ${sample.solutions.length}`);

// 逐题验证第一道，并对全部题做完整性检查
const first = sample.solutions[0];
const opts = normalizeOptions(first.accessories);
console.log("\n第1题:");
console.log("  选项:", opts);
console.log("  正确答案:", choiceToLetters(first.correctAnswer));
console.log("  知识点:", extractKeypoints(first.keypoints));
console.log("  出处:", first.source);

// correctAnswer.choice="2" 应 -> C
check("第1题答案=C", choiceToLetters(first.correctAnswer), "C");
check("第1题选项A", opts.A, "齐头并进 支撑力");
check("第1题选项C", opts.C, "面面俱到 成熟度");
check(
  "第1题知识点",
  extractKeypoints(first.keypoints),
  "词的辨析-搭配对象、对应关系-解释说明、对应关系-前后呼应、混搭填空"
);

// 全量：每题都应能抽出题干、4个选项、合法答案字母（答案取自样本自身）
sample.solutions.forEach((q, i) => {
  const content = stripHtml(q.content);
  const o = normalizeOptions(q.accessories);
  const ans = choiceToLetters(q.correctAnswer);
  if (!content) { fail++; console.log(`  FAIL 第${i + 1}题 题干为空`); }
  if (!o || Object.keys(o).length < 4) { fail++; console.log(`  FAIL 第${i + 1}题 选项不足4个`); }
  if (!/^[A-G]+$/.test(ans || "")) { fail++; console.log(`  FAIL 第${i + 1}题 答案非法: ${ans}`); }
  else pass++;
});

// ---- 跨接口合并：题目接口先到，作答接口后到，按 id 回填并判对错 ----
console.log("\n跨接口合并测试:");
const items = sample.solutions.map((q) => ({
  id: q.id,
  content: stripHtml(q.content),
  correct_answer: choiceToLetters(q.correctAnswer),
}));
// 模拟作答接口：第1题故意选错（正确答案外的一个字母），第2题选对；
// 剩余题目不提供作答，验证不会被误判。
const q0Correct = choiceToLetters(sample.solutions[0].correctAnswer);
const q0Wrong = q0Correct === "A" ? "B" : "A"; // 保证与正确答案不同
const answers = {
  [sample.solutions[0].id]: q0Wrong,
  [sample.solutions[1].id]: choiceToLetters(sample.solutions[1].correctAnswer),
};
const merged = simulateMerge(items, answers);
const q1 = merged.find((m) => m.id === sample.solutions[0].id);
const q2 = merged.find((m) => m.id === sample.solutions[1].id);
check("第1题回填作答", q1.user_answer, q0Wrong);
check("第1题判为做错", q1.is_correct, false);
check("第2题回填作答", q2.user_answer, choiceToLetters(sample.solutions[1].correctAnswer));
check("第2题判为做对", q2.is_correct, true);

// ---- 报告接口合并：用真实 report 样本的 status 标出错题 ----
// 报告数据内联（取自真实 report 接口的 data.userAnswers，只保留判对错所需字段）。
console.log("\n报告接口(对错状态)合并测试:");
const report = {
  code: 1,
  msg: "SUCCESS",
  data: {
    name: "专项智能练习（逻辑填空）",
    userAnswers: {
      "3_1_fad9r": { id: 16069947, status: 1, scoreRate: 1.0 },
      "3_1_ijslq": { id: 19526330, status: -1, scoreRate: 0.0 },
      "3_1_houmc": { id: 18643660, status: 1, scoreRate: 1.0 },
      "3_1_cptfh": { id: 13432305, status: 1, scoreRate: 1.0 },
      "3_1_houqb": { id: 18643787, status: -1, scoreRate: 0.0 },
      "3_1_cs40u": { id: 13504542, status: -1, scoreRate: 0.0 },
      "3_1_cptfc": { id: 13432300, status: -1, scoreRate: 0.0 },
      "3_1_houmu": { id: 18643678, status: 1, scoreRate: 1.0 },
      "3_1_houn9": { id: 18643689, status: 1, scoreRate: 1.0 },
      "3_1_houn8": { id: 18643688, status: 1, scoreRate: 1.0 },
      "3_1_hov0s": { id: 18643996, status: 1, scoreRate: 1.0 },
      "3_1_cptfi": { id: 13432306, status: 1, scoreRate: 1.0 },
      "3_1_hov13": { id: 18644003, status: 1, scoreRate: 1.0 },
      "3_1_gl25i": { id: 17467570, status: -1, scoreRate: 0.0 },
      "3_1_ijsl8": { id: 19526312, status: -1, scoreRate: 0.0 },
    },
  },
};
const correctness = extractCorrectness(report);
// 报告里 correctCount=9 / 15，应有 6 道错题（status===-1）
const wrongIds = Object.entries(correctness)
  .filter(([k]) => k.startsWith("3_1_")) // 只数 globalId，避免 id 重复计数
  .filter(([, ok]) => ok === false)
  .map(([k]) => k);
check("报告解析出6道错题", wrongIds.length, 6);
// 抽查：3_1_cptfc status=-1 应为错，3_1_houmu status=1 应为对
check("3_1_cptfc 判为错", correctness["3_1_cptfc"], false);
check("3_1_houmu 判为对", correctness["3_1_houmu"], true);

// 模拟：题目接口(2题, 带 globalId) + 报告接口(对错) 跨请求合并
const items2 = sample.solutions.map((q) => ({
  id: q.id,
  globalId: q.globalId,
  content: stripHtml(q.content),
  correct_answer: choiceToLetters(q.correctAnswer),
}));
// 用 globalId 把报告对错回填到题目
for (const it of items2) {
  if (it.globalId in correctness) it.is_correct = correctness[it.globalId];
}
const houmu = items2.find((m) => m.globalId === "3_1_houmu");
const houn8 = items2.find((m) => m.globalId === "3_1_houn8");
check("样本题1(houmu)回填为做对", houmu.is_correct, true);
check("样本题2(houn8)回填为做对", houn8.is_correct, true);

// ---- 报告带作答选项 + 用时：验证嵌套 answer.choice 与 time 抽取 ----
console.log("\n报告(作答选项+用时)测试:");
const REPORT_FULL = {
  code: 1,
  msg: "SUCCESS",
  data: {
    name: "专项智能练习（逻辑填空）",
    userAnswers: {
      "3_1_houmu": { key: "3_1_houmu", id: 18643678, time: 7, answer: { choice: "2", type: 201 }, status: 1, scoreRate: 1 },
      "3_1_cptfc": { key: "3_1_cptfc", id: 13432300, time: 92, answer: { choice: "2", type: 201 }, status: -1, scoreRate: 0 },
      "3_1_cs40u": { key: "3_1_cs40u", id: 13504542, time: 95, answer: { choice: "0", type: 201 }, status: -1, scoreRate: 0 },
    },
  },
};
const ans = extractAnswers(REPORT_FULL);
const times = extractTimes(REPORT_FULL);
// houmu 选 choice="2" -> C（且做对，正确答案也是 C）
check("houmu 作答选项=C", ans["3_1_houmu"], "C");
check("cptfc 作答选项=C(误选)", ans["3_1_cptfc"], "C");
check("cs40u 作答选项=A", ans["3_1_cs40u"], "A");
// 数字 id 也应能取到同一作答
check("按数字 id 取作答", ans["18643678"], "C");
// 用时
check("houmu 用时=7s", times["3_1_houmu"], 7);
check("cptfc 用时=92s", times["3_1_cptfc"], 92);

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
