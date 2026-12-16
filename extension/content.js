// 主世界负责拦截，当前页只合并题目与报告，后台统一管理各页待同步的练习。
(function () {
  "use strict";

  const questions = createQuestionMerger();
  let report;
  let lastCapture;

  // 保留旧版的动态注入备用入口。injected.js 自身会阻止重复安装。
  if (document.head || document.documentElement) {
    const script = document.createElement("script");
    script.src = chrome.runtime.getURL("injected.js");
    script.onload = () => script.remove();
    (document.head || document.documentElement).appendChild(script);
  }

  function practiceTime(payload) {
    const value = payload.endTime ?? payload.finishTime ?? payload.submitTime;
    if (!value) return;
    let date;
    if (/^(\d{10}|\d{13})$/.test(String(value))) {
      date = new Date(Number(value) * (String(value).length === 10 ? 1000 : 1));
    } else if (typeof value === "string" && /(?:Z|[+-]\d\d:?\d\d)$/i.test(value)) {
      date = new Date(value);
    }
    if (date && Number.isFinite(date.getTime())) return date.toISOString();
  }

  function capture(msg) {
    const payload = unwrap(msg.payload);
    if (!payload || typeof payload !== "object") return false;
    const items = extractFromApi(payload);
    if (items.length) questions.mergeCaptured(items);

    const answers = extractAnswers(payload);
    const correctness = extractCorrectness(payload);
    if (Object.keys(correctness).length || Object.keys(answers).length) {
      const id = payload.reportId ?? payload.userExerciseId ?? payload.exerciseId;
      // 每次报告给出本次练习的作答快照。重新匹配已抓到的题目，避免串用上次练习的作答。
      report = {
        report_id: id == null || id === "" ? undefined : "fenbi:" + id,
        practiced_at: practiceTime(payload),
        keypoint_stats: extractKeypointStats(payload),
        answers,
        correctness,
        times: extractTimes(payload),
        module: toStandardModule(payload.name || payload.title),
        // 只遍历原始作答表。extractCorrectness 中每题可能同时登记了两种 ID。
        records: Object.entries(payload.userAnswers || {}).map(([key, row]) => ({
          key: Array.isArray(payload.userAnswers) ? String(row?.id ?? key) : key,
          id: row?.id,
        })),
      };
    } else if (!items.length) return false;
    return persist(false);
  }

  async function persist(force) {
    if (!report) return false;
    const merger = createQuestionMerger();
    merger.mergeCaptured(questions.list(), report.answers, report.correctness, report.times);
    const byId = new Map();
    const attempts = [];
    const identity = [];
    for (const { key, id } of report.records) {
      if (!key.trim()) continue;
      byId.set(key, key);
      if (id != null) byId.set(String(id), key);
      const is_correct = report.correctness[key];
      const time_spent = report.times[key];
      const user_answer = report.answers[key];
      // 仅使用报告字段生成指纹，迟到的题干或模块名不会改变练习 ID。
      identity.push([key, user_answer, is_correct, time_spent]);
      if (typeof is_correct === "boolean") {
        attempts.push({ question_id: key, is_correct, time_spent, module: report.module });
      }
    }
    const items = merger.list()
      .filter((q) => typeof q.is_correct === "boolean")
      .map((q) => ({ ...q, question_id: byId.get(q.globalId) || byId.get(String(q.id)) }));
    if (!items.length && !attempts.length) return false;
    const { report_id, practiced_at, keypoint_stats } = report;
    const batch = { report_id, practiced_at, items, keypoint_stats, attempts, identity };
    const signature = JSON.stringify(batch);
    if (!force && signature === lastCapture) return true;
    const response = await chrome.runtime.sendMessage({
      action: "enqueue", batch,
    });
    if (!response?.ok) throw new Error(response?.error || "保存练习失败");
    lastCapture = signature;
    return true;
  }

  window.addEventListener("message", async (event) => {
    if (event.source !== window || event.data?.__gk_source !== "fenbi-intercept") return;
    try {
      await capture(event.data);
    } catch (error) {
      console.warn("[考公AI] 抓取失败", error.message);
    }
  });

  chrome.runtime.onMessage.addListener((req, _sender, respond) => {
    if (req.action !== "collect") return;
    persist(true).then(
      (ok) => respond({ ok }),
      (error) => respond({ ok: false, error: error.message })
    );
    return true;
  });

  // ---- 从粉笔接口 JSON 中抽取题目 ----
  // 基于粉笔解析页 solutions 接口的真实结构编写（见 backend/tests/fenbi_sample.json）：
  //   {
  //     name: "专项智能练习（逻辑填空）",   // 顶层练习名，可作模块/题型线索
  //     solutions: [ { id, content(HTML), accessories:[{type:101, options:[...]}],
  //                    solution(HTML 解析), source(题目出处),
  //                    keypoints:[{name}], correctAnswer:{choice:"2", type:201} } ],
  //     userAnswers: {...}   // 「你的答案」通常来自另一份 report/answers 接口，见下
  //   }
  function extractFromApi(payload) {
    const results = [];
    if (!payload) return results;
    // 粉笔部分接口外层包了 {code, data, msg}，先拆壳
    payload = unwrap(payload);
    if (!payload) return results;

    // 顶层练习名，如「专项智能练习（逻辑填空）」，用于推断模块
    const exerciseName = payload.name || payload.title || null;

    // 真实结构下 solutions 数组的每个元素就是一道完整的题
    let solutions = payload.solutions;
    // 兼容个别接口把题目放在 questions / exercise.questions 下
    if (!Array.isArray(solutions)) {
      solutions =
        payload.questions ||
        payload.exercise?.questions ||
        (Array.isArray(payload) ? payload : null);
    }
    if (!Array.isArray(solutions)) return results;

    for (const q of solutions) {
      if (!q || typeof q !== "object") continue;
      const content = stripHtml(q.content || "");
      if (!content) continue;

      const { module, subType } = guessModule(exerciseName, q);
      // 细分题型（逻辑填空等）并入知识点，避免归到六大模块后丢失
      let keypoints = extractKeypoints(q.keypoints);
      if (subType) {
        keypoints = keypoints ? `${subType}、${keypoints}` : subType;
      }

      results.push({
        id: q.id ?? q.globalId ?? null,
        // globalId（如 "3_1_houmu"）：报告接口的 userAnswers 用它做 key，
        // 保留下来才能把「对错状态」正确回填到题目上。
        globalId: q.globalId ?? null,
        content,
        options: normalizeOptions(q.accessories),
        correct_answer: choiceToLetters(q.correctAnswer),
        explanation: stripHtml(q.solution || q.explanation || ""),
        // keypoints：细分题型 + 粉笔原始知识点，「、」分隔
        keypoints,
        // 题目出处，如「2026年天津市…第29题」
        origin: q.source || null,
        module,
        source: "fenbi",
      });
    }
    return results;
  }

  // 从任意 payload 里提取 id/globalId -> 用户作答字母（如 "C"、"AC"）的映射。
  // 兼容粉笔常见的几种答题卡/report 结构；供同 payload 与跨接口合并共用。
  function extractAnswers(payload) {
    const map = {};
    payload = unwrap(payload);
    if (!payload || typeof payload !== "object") return map;

    const candidates = [
      payload.userAnswers,
      payload.answers,
      payload.answer,
      payload.report?.answers,
      payload.userExerciseVO?.answers,
      payload.sheet?.answers,
    ];

    const put = (key, choiceLike) => {
      if (key == null) return;
      const letters = choiceToLetters(choiceLike);
      if (letters) map[key] = letters;
    };

    for (const c of candidates) {
      if (!c) continue;
      if (Array.isArray(c)) {
        // 形如 [{questionId, answer:{choice}}] 或 [{id, choice}]
        for (const a of c) {
          if (!a || typeof a !== "object") continue;
          put(a.questionId ?? a.id ?? a.questionIndex, a);
          if (a.id != null) put(a.id, a);
        }
      } else if (typeof c === "object") {
        // 报告接口形如 { "3_1_houmu": {id, answer:{choice:"2"}, status, time} }
        // 用 globalId(key) 与数字 id 都登记，便于跨接口按任一 id 匹配。
        for (const [k, v] of Object.entries(c)) {
          put(k, v);
          if (v && typeof v === "object" && v.id != null) put(v.id, v);
        }
      }
    }
    return map;
  }

  // 从报告接口提取 id/globalId -> 每题用时（秒）。userAnswers 每项含 time 字段。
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
        map[gid] = Math.round(t);
        if (v.id != null) map[v.id] = Math.round(t);
      }
    }
    return map;
  }

  // 从报告接口的 subReports 里提取「按知识点的正确率树」。
  // 结构：subReports[].courseReports[].details[] 是一棵树，
  //   每个节点 { name, questionCount, correctCount, time, children[] }。
  // 我们取所有叶子节点（children 为空）作为最细的知识点统计。
  // 注意：这里连做对的题也统计，因此哪怕只同步错题，也能算出真实正确率。
  function extractKeypointStats(payload) {
    const stats = [];
    payload = unwrap(payload);
    if (!payload || typeof payload !== "object") return stats;

    const subReports = payload.subReports;
    if (!Array.isArray(subReports)) return stats;

    // 递归遍历一棵 details 树，收集叶子节点
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      const children = node.children;
      const hasChildren = Array.isArray(children) && children.length > 0;
      if (hasChildren) {
        for (const c of children) walk(c);
      } else if (node.name && typeof node.questionCount === "number") {
        // 叶子：真正的最细知识点
        stats.push({
          name: node.name,
          question_count: node.questionCount,
          correct_count: node.correctCount ?? 0,
          time: typeof node.time === "number" ? node.time : null,
        });
      }
    };

    for (const sr of subReports) {
      const courseReports = sr && sr.courseReports;
      if (!Array.isArray(courseReports)) continue;
      for (const cr of courseReports) {
        const details = cr && cr.details;
        if (Array.isArray(details)) for (const d of details) walk(d);
      }
    }
    return stats;
  }

  // 剥掉粉笔常见的 { code, data, msg } 外壳，返回真正的数据体。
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

  // 从报告接口提取 id/globalId -> 是否做对 的映射。
  // 报告的 userAnswers 每项形如 { key, id, status, scoreRate }：
  //   status===1 且 scoreRate>=1 视为做对；status===-1 视为做错。
  function extractCorrectness(payload) {
    const map = {};
    payload = unwrap(payload);
    if (!payload || typeof payload !== "object") return map;

    const ua = payload.userAnswers;
    if (!ua || typeof ua !== "object") return map;

    for (const [gid, v] of Object.entries(ua)) {
      if (!v || typeof v !== "object") continue;
      if (!("status" in v) && !("scoreRate" in v)) continue;
      if (v.status !== 1 && v.status !== -1 && typeof v.scoreRate !== "number") continue;
      const correct =
        v.status === 1 || (typeof v.scoreRate === "number" && v.scoreRate >= 1);
      // 用 globalId（key）与数字 id 都登记，便于跨接口匹配
      map[gid] = correct;
      if (v.id != null) map[v.id] = correct;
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

  // 把粉笔的细分题型（逻辑填空、图形推理…）归到系统的六大模块。
  // 看板与错题本按六大模块统计，必须落到这六个值之一，否则统计对不上。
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

  // 从练习名里提取细分题型，如「专项智能练习（逻辑填空）」-> 逻辑填空
  function extractSubType(exerciseName, q) {
    if (exerciseName) {
      const m = exerciseName.match(/[（(]([^）)]+)[）)]/);
      if (m) return m[1];
      return exerciseName;
    }
    return (q && q.categoryName) || null;
  }

  // 返回 { module: 六大模块之一, subType: 细分题型 }
  function guessModule(exerciseName, q) {
    const subType = extractSubType(exerciseName, q);
    // 先用细分题型判，判不出再结合题目出处
    const hint = (subType || "") + " " + ((q && q.source) || "");
    return { module: toStandardModule(hint), subType };
  }

  function normalizeOptions(accessories) {
    if (!Array.isArray(accessories)) return null;
    // 选项在 type===101 的 accessory 的 options 数组里，是纯字符串、无 ABCD 前缀
    const opt = accessories.find(
      (a) => a && a.type === 101 && Array.isArray(a.options)
    ) || accessories.find((a) => a && Array.isArray(a.options));
    if (!opt) return null;

    const labels = ["A", "B", "C", "D", "E", "F", "G"];
    const map = {};
    opt.options.forEach((o, i) => {
      map[labels[i] || String(i)] = stripHtml(o);
    });
    return map;
  }

  // 把 correctAnswer 转成字母。真实结构 correctAnswer.choice 是字符串下标：
  //   "2" -> C，"0,2" -> AC。也兼容已是字母 / 纯数字 / {answer} 的情况。
  function choiceToLetters(ans) {
    if (ans == null) return null;
    let raw;
    if (typeof ans === "object") {
      // 报告接口的作答嵌在 answer.choice：{ answer: { choice: "2" } }
      // 递归一层取出真正的 choice 字符串。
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
    // 已经是字母答案
    if (/^[A-Ga-g][A-Ga-g,\s]*$/.test(raw)) {
      return raw.replace(/[,\s]/g, "").toUpperCase();
    }
    // 数字下标，可能是 "2" 或 "0,2"
    return raw
      .split(/[,\s]+/)
      .filter((x) => x !== "")
      .map((n) => labels[Number(n)] ?? "")
      .join("");
  }

  function stripHtml(html) {
    if (!html) return "";
    var s = String(html);
    // 保留所有粉笔域名的图片（公式 tex + 图形推理选项图等）
    s = s.replace(/<img[^>]*>/gi, function(tag) {
      var m = tag.match(/src=["']([^"']+)["']/i);
      if (!m) return "";
      var src = m[1].indexOf("//") === 0 ? "https:" + m[1] : m[1];
      if (!/(?:fb|fenbi|fenbike)/i.test(src)) return "";
      var cls = /flag=["']tex["']/i.test(tag) ? "tex" : "fig";
      return '<img class="' + cls + '" src="' + src + '">';
    });
    // 逻辑填空横线 <u>…</u> 转可见占位符
    s = s.replace(/<u\b[^>]*>[\s\S]*?<\/u>/gi, "＿＿＿＿");
    // 剥离其余标签（保留 tex img）
    s = s.replace(/<(?!img\b)[^>]+>/gi, "");
    return s.replace(/[ \t\r\n]+/g, " ").trim();
  }
})();
