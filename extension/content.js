// content.js —— 注入到粉笔网页面，负责抓取错题数据。
//
// 粉笔的练习解析数据主要来自其内部 API（返回 JSON）。前端 SPA 渲染后，
// 原始接口响应不一定还挂在 DOM 上，因此这里用两条腿走路：
//   1. 拦截 fetch / XMLHttpRequest，缓存粉笔接口返回的题目 JSON（最可靠）；
//   2. 兜底：直接从解析页 DOM 里按结构提取。
//
// 抓到的数据经 normalize 统一成后端 /api/questions/sync 期望的字段，
// 通过 window.postMessage 交给页内注入脚本，再由 content script 转存到
// chrome.storage，popup 点击“同步”时读取并 POST 给后端。

(function () {
  "use strict";

  // ---- 1. 注入页内 hook 脚本（content script 无法直接改写页面的 fetch）----
  function injectInterceptor() {
    const script = document.createElement("script");
    script.src = chrome.runtime.getURL("injected.js");
    script.onload = function () {
      this.remove();
    };
    (document.head || document.documentElement).appendChild(script);
  }

  // ---- 2. 接收页内脚本抓到的原始接口数据 ----
  // 题目（solutions 接口）与报告数据（作答/对错/用时）往往来自两个独立请求、
  // 先后到达。核心难点：题目有 id(数字) 与 globalId(如 "3_1_houmu") 两个标识，
  // 报告接口用 globalId 做 key。为避免「用错 key 匹配不上」导致对错回填失败或
  // 产生幽灵占位记录，这里把两类数据分开存，再按「任一 id 相同」回填。
  //
  // capturedMap: 题目记录，key 统一优先用 globalId（其次数字 id、再次 content）。
  const capturedMap = new Map();
  // pendingReport: 报告数据，同时用 globalId 与数字 id 双键索引到同一条记录，
  // 值形如 { user_answer, is_correct, time_spent }。题目到达后按任一 id 取用。
  const pendingReport = new Map();
  // 知识点正确率统计：知识点名 -> { questionCount, correctCount, time }
  // 来自报告接口 subReports 里的知识点树叶子节点，用于弱项雷达图。
  const keypointStatsMap = new Map();

  // 题目的稳定主键：优先 globalId（与报告接口对齐），其次数字 id，再次题干。
  function questionKey(item) {
    if (item.globalId != null && item.globalId !== "") return "g:" + item.globalId;
    if (item.id != null) return "i:" + item.id;
    return "c:" + (item.content || "");
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.__gk_source !== "fenbi-intercept") return;
    try {
      // 诊断：打印每个转发数据的 URL 与顶层结构，定位题目到底藏在哪个字段
      try {
        const p = msg.payload;
        const top = p && typeof p === "object" ? Object.keys(p) : typeof p;
        const dataKeys =
          p && p.data && typeof p.data === "object"
            ? Object.keys(p.data)
            : null;
        console.log(
          "[考公AI][诊断] 收到:",
          (msg.url || "").split("?")[0],
          "\n  顶层键:", JSON.stringify(top),
          dataKeys ? "\n  data键: " + JSON.stringify(dataKeys) : ""
        );
      } catch (e) {}

      // 一份响应可能是「题目接口」或「报告接口」，也可能两者都有。
      // 题目：solutions[]；作答字母：极少数接口才有；对错：report 的 userAnswers.status。
      const items = extractFromApi(msg.url, msg.payload);
      const answers = extractAnswers(msg.payload);
      const correctness = extractCorrectness(msg.payload);
      const times = extractTimes(msg.payload);
      // 报告接口的 subReports 里有按知识点的正确率树，抽出来做弱项雷达
      const kpStats = extractKeypointStats(msg.payload);
      if (kpStats.length) mergeKeypointStats(kpStats);
      if (
        items.length ||
        Object.keys(answers).length ||
        Object.keys(correctness).length ||
        Object.keys(times).length
      ) {
        mergeCaptured(items, answers, correctness, times);
      } else if (kpStats.length) {
        persist();
      }
    } catch (e) {
      // 解析失败静默忽略，避免污染页面
      console.debug("[考公AI] 解析接口数据失败", e);
    }
  });

  // 合并题目与报告数据。题目按稳定主键入库；报告数据（作答/对错/用时）
  // 先并入 pendingReport（双键索引），再统一回填。彻底避免因 id 形式不一致
  // 产生幽灵占位记录，或对错回填不上。
  function mergeCaptured(items, answers, correctness, times) {
    times = times || {};

    // 1) 题目入库（只有「有题干」的才是真题目，占最终计数）
    for (const it of items) {
      if (!it.content) continue;
      const key = questionKey(it);
      const prev = capturedMap.get(key) || {};
      capturedMap.set(key, { ...prev, ...it });
    }

    // 2) 报告数据并入 pendingReport（globalId 与数字 id 都指向同一条）
    const stash = (id, patch) => {
      if (id == null || id === "") return;
      const k = String(id);
      pendingReport.set(k, { ...(pendingReport.get(k) || {}), ...patch });
    };
    for (const [id, letters] of Object.entries(answers)) {
      stash(id, { user_answer: letters });
    }
    for (const [id, isCorrect] of Object.entries(correctness)) {
      stash(id, { is_correct: isCorrect });
    }
    for (const [id, seconds] of Object.entries(times)) {
      stash(id, { time_spent: seconds });
    }

    // 3) 把报告数据回填到题目：按题目的 globalId / 数字 id 任一命中即可
    for (const item of capturedMap.values()) {
      const rep =
        (item.globalId != null && pendingReport.get(String(item.globalId))) ||
        (item.id != null && pendingReport.get(String(item.id))) ||
        null;
      if (!rep) continue;
      if (rep.user_answer != null) item.user_answer = rep.user_answer;
      if (rep.is_correct != null) item.is_correct = rep.is_correct;
      if (rep.time_spent != null) item.time_spent = rep.time_spent;
      // 报告未直接给对错、但有作答与正确答案时，按字母判定
      recomputeCorrectness(item);
    }

    persist();
  }

  // 有正确答案与用户答案时，按字母判定对错（报告接口已直接给 is_correct 时不覆盖）
  function recomputeCorrectness(item) {
    if (item.correct_answer && item.user_answer) {
      item.is_correct = item.correct_answer === item.user_answer;
    }
  }

  function persist() {
    // 只持久化「像样的题目」（有题干的），过滤掉纯作答占位记录
    const list = [...capturedMap.values()].filter((q) => q.content);
    const kpStats = [...keypointStatsMap.values()];
    chrome.storage.local.set({
      gk_captured: list,
      gk_keypoint_stats: kpStats,
      gk_updated: Date.now(),
    });
  }

  // ---- 知识点正确率统计（弱项雷达数据源）----
  // 报告接口的 subReports[].courseReports[].details[] 是一棵知识点树，
  // 叶子节点（children 为空）是最细的知识点，含 name / questionCount /
  // correctCount / time。这里深度遍历，只取叶子，避免父子重复计数。
  function extractKeypointStats(payload) {
    const out = [];
    payload = unwrap(payload);
    if (!payload || typeof payload !== "object") return out;

    const subReports = payload.subReports;
    if (!Array.isArray(subReports)) return out;

    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      const children = node.children;
      const hasChildren = Array.isArray(children) && children.length > 0;
      if (hasChildren) {
        for (const c of children) walk(c);
      } else if (node.name && typeof node.questionCount === "number") {
        // 叶子知识点
        out.push({
          name: node.name,
          question_count: node.questionCount,
          correct_count: node.correctCount || 0,
          time: typeof node.time === "number" ? node.time : null,
        });
      }
    };

    for (const sr of subReports) {
      const courseReports = sr && sr.courseReports;
      if (!Array.isArray(courseReports)) continue;
      for (const cr of courseReports) {
        if (cr && Array.isArray(cr.details)) {
          for (const d of cr.details) walk(d);
        }
      }
    }
    return out;
  }

  // 按知识点名累加（同一知识点可能出现在多次练习里）
  function mergeKeypointStats(stats) {
    for (const s of stats) {
      const prev = keypointStatsMap.get(s.name) || {
        name: s.name,
        question_count: 0,
        correct_count: 0,
        time: 0,
      };
      prev.question_count += s.question_count;
      prev.correct_count += s.correct_count;
      if (typeof s.time === "number") prev.time += s.time;
      keypointStatsMap.set(s.name, prev);
    }
  }

  // ---- 从粉笔接口 JSON 中抽取题目 ----
  // 基于粉笔解析页 solutions 接口的真实结构编写（见 backend/tests/fenbi_sample.json）：
  //   {
  //     name: "专项智能练习（逻辑填空）",   // 顶层练习名，可作模块/题型线索
  //     solutions: [ { id, content(HTML), accessories:[{type:101, options:[...]}],
  //                    solution(HTML 解析), source(题目出处),
  //                    keypoints:[{name}], correctAnswer:{choice:"2", type:201} } ],
  //     userAnswers: {...}   // 「你的答案」通常来自另一份 report/answers 接口，见下
  //   }
  function extractFromApi(url, payload) {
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

    // 「你的答案」：解析接口本身通常不含，但个别接口题目与作答同在一份 payload。
    // 这里先就地抽一次，跨接口的作答由 content.js 的 mergeCaptured 按 id 回填。
    const answerMap = extractAnswers(payload);

    for (const q of solutions) {
      if (!q || typeof q !== "object") continue;
      const content = stripHtml(q.content || "");
      if (!content) continue;

      const ua = answerMap[q.id] ?? answerMap[q.globalId];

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
        user_answer: ua ?? null,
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
        map[gid] = t;
        if (v.id != null) map[v.id] = t;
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

  // 把新抓到的知识点统计并入全局（同名累加做对/总数，跨练习累积）
  function mergeKeypointStats(stats) {
    for (const s of stats) {
      if (!s.name) continue;
      const prev = keypointStatsMap.get(s.name) || {
        name: s.name,
        question_count: 0,
        correct_count: 0,
        time: 0,
      };
      prev.question_count += s.question_count || 0;
      prev.correct_count += s.correct_count || 0;
      if (typeof s.time === "number") prev.time += s.time;
      keypointStatsMap.set(s.name, prev);
    }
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
  // 注意：这里只给对错，不含具体作答选项（粉笔该接口未提供）。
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

  // ---- 3. DOM 兜底抓取（当接口拦截没拿到时）----
  function scrapeDom() {
    const results = [];
    // 粉笔解析页每道题通常在 .solution-item / .question 容器里
    const nodes = document.querySelectorAll(
      ".solution-item, .question-item, [class*='solution']"
    );
    nodes.forEach((node) => {
      const contentEl = node.querySelector(
        "[class*='content'], .question-content, .stem"
      );
      const content = contentEl ? stripHtml(contentEl.innerHTML) : "";
      if (!content) return;
      const explEl = node.querySelector(
        "[class*='explain'], [class*='analysis'], .solution-content"
      );
      results.push({
        content,
        explanation: explEl ? stripHtml(explEl.innerHTML) : null,
        source: "fenbi",
      });
    });
    return results;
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

  // ---- 4. 响应 popup 的抓取请求 ----
  chrome.runtime.onMessage.addListener((req, _sender, sendResponse) => {
    if (req.action === "collect") {
      // 只用接口拦截结果。DOM 兜底(scrapeDom)在报告页会抓进统计文字当假题，
      // 弊大于利，已停用；题目一律从 static/solution 接口的 JSON 解析。
      const items = [...capturedMap.values()].filter((q) => q.content);
      const keypointStats = [...keypointStatsMap.values()];
      sendResponse({ ok: true, items, keypointStats });
    }
    return true;
  });

  // 注意：拦截脚本 injected.js 现在由 manifest 以 MAIN world + document_start
  // 直接注入（同步就位，能拦到页面最早的请求），不再需要这里动态插入。
  // 保留 injectInterceptor 作为兜底：万一 MAIN world 注入失败，仍尝试动态插入一次。
  if (typeof injectInterceptor === "function") {
    try {
      injectInterceptor();
    } catch (e) {}
  }
})();
