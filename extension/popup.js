// popup.js —— 展示已捕获数量、触发抓取、把数据 POST 到后端 /api/questions/sync。

const $ = (id) => document.getElementById(id);

const API_KEY = "gk_api_base";
const AUTO_KEY = "gk_auto_diagnose";
const WRONG_ONLY_KEY = "gk_wrong_only";

// 只统计做错的题（is_correct === false）。is_correct 为 undefined 表示
// 尚未拿到对错（可能只抓到解析、还没抓报告），这类不计入错题数。
function wrongOnly(items) {
  return items.filter((q) => q.is_correct === false);
}

// ---- 初始化：读取已捕获数据与用户配置 ----
async function init() {
  const store = await chrome.storage.local.get([
    "gk_captured",
    "gk_updated",
    API_KEY,
    AUTO_KEY,
    WRONG_ONLY_KEY,
  ]);

  renderCount(store.gk_captured || []);
  renderUpdated(store.gk_updated);

  // 存储里若是旧端口（8000/8001），自动纠正为 HTML 里的当前默认端口，
  // 避免因历史配置一直打到已失效的端口而同步失败。
  if (store[API_KEY]) {
    const saved = String(store[API_KEY]);
    if (/:800[01]/.test(saved)) {
      // 保留默认值（HTML 里的 8010），并清掉旧存储
      chrome.storage.local.remove(API_KEY);
    } else {
      $("api").value = saved;
    }
  }
  $("autoDiag").checked = Boolean(store[AUTO_KEY]);
  // 默认只同步错题（未设置过时默认勾选）
  $("wrongOnly").checked = store[WRONG_ONLY_KEY] !== false;
}

function renderCount(items) {
  const wrong = wrongOnly(items).length;
  $("count").textContent = String(items.length);
  if ($("wrongCount")) $("wrongCount").textContent = String(wrong);
  // 有题即可同步（具体发多少由「只同步错题」开关决定）
  $("sync").disabled = items.length === 0;
}

function renderUpdated(ts) {
  if (!ts) {
    $("updated").textContent = "—";
    return;
  }
  const d = new Date(ts);
  $("updated").textContent = d.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function setStatus(msg, kind = "") {
  const el = $("status");
  el.textContent = msg;
  el.className = "status" + (kind ? " " + kind : "");
}

// ---- 重新抓取：向当前标签页 content script 发 collect 指令 ----
async function refresh() {
  setStatus("正在抓取…");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/fenbi\.com/.test(tab.url || "")) {
    setStatus("请在粉笔网（fenbi.com）解析页使用", "err");
    return;
  }
  try {
    const resp = await chrome.tabs.sendMessage(tab.id, { action: "collect" });
    if (resp && resp.ok) {
      const items = resp.items || [];
      // 合并进 storage（content script 也会写，这里以返回为准覆盖计数）
      await chrome.storage.local.set({
        gk_captured: items,
        gk_updated: Date.now(),
      });
      renderCount(items);
      renderUpdated(Date.now());
      setStatus(
        items.length
          ? `已抓取 ${items.length} 道题`
          : "未抓到数据，请确认已打开解析页并滚动加载",
        items.length ? "ok" : "err"
      );
    } else {
      setStatus("抓取失败，请刷新页面后重试", "err");
    }
  } catch (e) {
    setStatus("无法连接页面脚本，请刷新粉笔页面", "err");
  }
}

// ---- 同步：POST 到后端 ----
async function sync() {
  const base = $("api").value.trim().replace(/\/$/, "");
  const autoDiagnose = $("autoDiag").checked;
  const onlyWrong = $("wrongOnly").checked;

  await chrome.storage.local.set({
    [API_KEY]: base,
    [AUTO_KEY]: autoDiagnose,
    [WRONG_ONLY_KEY]: onlyWrong,
  });

  const store = await chrome.storage.local.get([
    "gk_captured",
    "gk_keypoint_stats",
  ]);
  const all = store.gk_captured || [];
  const keypointStats = store.gk_keypoint_stats || [];
  // 按开关决定同步范围：只发错题 or 全部
  const items = onlyWrong ? wrongOnly(all) : all;

  if (all.length === 0 && keypointStats.length === 0) {
    setStatus("没有可同步的数据", "err");
    return;
  }
  // 即使没有错题，只要有知识点统计（弱项雷达数据）也值得同步
  if (items.length === 0 && keypointStats.length === 0) {
    setStatus(
      "没有已判定的错题。可能只抓到了解析、还没抓到练习报告（含对错）。",
      "err"
    );
    return;
  }

  $("sync").disabled = true;
  setStatus(
    items.length
      ? `正在同步 ${items.length} 道题…`
      : `正在同步 ${keypointStats.length} 项知识点统计…`
  );

  try {
    const res = await fetch(`${base}/api/questions/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items,
        keypoint_stats: keypointStats,
        auto_diagnose: autoDiagnose,
      }),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    setStatus(
      `完成：新增 ${data.saved}，跳过 ${data.skipped}，诊断 ${data.diagnosed}`,
      "ok"
    );
    // 同步成功后清空本地缓存（题目与知识点统计），避免重复累加
    await chrome.storage.local.set({ gk_captured: [], gk_keypoint_stats: [] });
    renderCount([]);
  } catch (e) {
    setStatus(`同步失败：${e.message}（后端是否已启动？）`, "err");
  } finally {
    $("sync").disabled = false;
  }
}

$("refresh").addEventListener("click", refresh);
$("sync").addEventListener("click", sync);

init();
