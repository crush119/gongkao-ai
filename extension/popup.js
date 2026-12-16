"use strict";

const $ = (id) => document.getElementById(id);
let busy = false;

function setStatus(msg, kind = "") {
  $("status").textContent = msg;
  $("status").className = "status " + kind;
}

async function worker(message) {
  const result = await chrome.runtime.sendMessage(message);
  if (!result?.ok) throw new Error(result?.error || "无法读取待同步数据");
  return result.entries;
}

async function renderQueue() {
  const entries = await worker({ action: "pending" });
  const attempts = entries.flatMap(({ batch }) => batch.attempts || batch.items);
  const missing = entries.reduce((sum, { batch }) =>
    sum + Math.max(0, (batch.attempts?.length || 0) - batch.items.length), 0);
  $("count").textContent = String(attempts.length);
  $("wrongCount").textContent = String(attempts.filter((q) => q.is_correct === false).length);
  $("missing").textContent = missing ? `${missing} 道尚缺题目详情，当前仅同步作答统计` : "";
  const updated = Math.max(0, ...entries.map((entry) => entry.updated));
  $("updated").textContent = updated
    ? new Date(updated).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
    : "—";
  $("sync").disabled = busy || entries.length === 0;
}

async function init() {
  const store = await chrome.storage.local.get(["gk_api_base", "gk_auto_diagnose", "gk_wrong_only"]);
  if (store.gk_api_base) $("api").value = store.gk_api_base;
  $("autoDiag").checked = Boolean(store.gk_auto_diagnose);
  $("wrongOnly").checked = store.gk_wrong_only !== false;
  await renderQueue();
}

async function refresh() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || !/(^|\.)fenbi\.com$/i.test(new URL(tab.url).hostname)) {
    throw new Error("请在粉笔练习报告页使用");
  }
  const result = await chrome.tabs.sendMessage(tab.id, { action: "collect" }, { frameId: 0 });
  if (!result?.ok) {
    throw new Error(result?.error || "请等待题目和作答报告加载完毕");
  }
  setStatus("当前练习已加入待同步列表", "ok");
}

function payloadFor(batch, onlyWrong, autoDiagnose) {
  const attempts = batch.attempts || batch.items
    .filter((q) => typeof q.is_correct === "boolean")
    .map(({ question_id, module, is_correct, time_spent }) =>
      ({ question_id, module, is_correct, time_spent }));
  const items = onlyWrong ? batch.items.filter((q) => q.is_correct === false) : batch.items;
  return { ...batch, items, attempts, auto_diagnose: autoDiagnose };
}

async function sync() {
  const base = $("api").value.trim().replace(/\/$/, "");
  const auto = $("autoDiag").checked;
  const wrongOnly = $("wrongOnly").checked;
  await chrome.storage.local.set({
    gk_api_base: base, gk_auto_diagnose: auto, gk_wrong_only: wrongOnly,
  });
  const entries = await worker({ action: "pending" });
  let saved = 0, skipped = 0, diagnosed = 0, failed = 0, done = 0;
  for (const { batch, revision } of entries) {
    const payload = payloadFor(batch, wrongOnly, auto);
    if (!payload.items.length && !payload.attempts.length && !payload.keypoint_stats.length) {
      continue;
    }
    setStatus(`正在同步第 ${done + 1} 份练习，共 ${entries.length} 份…`);
    const response = await fetch(base + "/api/questions/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.report_id !== batch.report_id || data.accepted_attempts !== payload.attempts.length) {
      throw new Error("后端未确认报告或作答数量，请检查后端版本");
    }
    if (data.received !== payload.items.length || data.saved + data.skipped !== data.received) {
      throw new Error("后端未确认本次同步");
    }
    await worker({ action: "ack", report_id: batch.report_id, revision });
    saved += data.saved;
    skipped += data.skipped;
    diagnosed += data.diagnosed;
    failed += data.diagnosis_failed || 0;
    done++;
  }
  if (!done) throw new Error("没有已判定的作答，请打开练习报告后重新抓取");
  const summary = `同步 ${done} 份练习，新增 ${saved}，跳过 ${skipped}，诊断 ${diagnosed}`;
  setStatus(failed ? summary + `，${failed} 道诊断失败，可在错题本重试` : summary,
    failed ? "err" : "ok");
}

async function run(action) {
  if (busy) return;
  busy = true;
  $("sync").disabled = $("refresh").disabled = true;
  try {
    await action();
  } catch (error) {
    setStatus(`操作失败，${error.message}。未确认的练习会保留。`, "err");
  } finally {
    busy = false;
    $("refresh").disabled = false;
    await renderQueue().catch((error) => setStatus(error.message, "err"));
  }
}

$("refresh").addEventListener("click", () => run(refresh));
$("sync").addEventListener("click", () => run(sync));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && !busy && Object.keys(changes).some((k) => k.startsWith("gk_batch:"))) {
    renderQueue().catch((error) => setStatus(error.message, "err"));
  }
});
init().catch((error) => setStatus(error.message, "err"));
