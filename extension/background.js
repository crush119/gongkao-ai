"use strict";

// 所有页面共用这个写入者。只在本地存储读改写期间排队，网络请求由弹窗负责。
const PREFIX = "gk_batch:";
const storage = chrome.storage.local;
let writes = Promise.resolve();

async function fingerprint(value) {
  const data = new TextEncoder().encode(JSON.stringify(value));
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
}

function compareIds(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

async function enqueue({ report_id, practiced_at, items, keypoint_stats, attempts = [], identity = [] }) {
  const questions = new Map();
  for (const item of items) {
    const sourceId = String(item.question_id || item.globalId || (item.id ?? "")).trim();
    const id = !sourceId
      ? "content:" + await fingerprint([item.content, item.options])
      : sourceId;
    questions.set(id, { ...item, question_id: id });
  }
  const ordered = [...questions.values()].sort((a, b) => compareIds(a.question_id, b.question_id));
  if (!report_id) {
    const rows = identity.length
      ? identity.sort((a, b) => compareIds(a[0], b[0]))
      : ordered.map((q) => [q.question_id, q.user_answer, q.is_correct, q.time_spent]);
    report_id = "fenbi:sha256:" + await fingerprint([practiced_at, rows.length ? rows : keypoint_stats]);
  }

  const key = PREFIX + report_id;
  const previous = (await storage.get(key))[key];
  const prior = previous?.batch;
  // 同一练习的完整报告可重复到达，知识点统计是快照。分批补齐的题目按 ID 合并。
  const merged = new Map(prior?.items.map((q) => [q.question_id, q]));
  for (const q of ordered) merged.set(q.question_id, q);
  const records = new Map(prior?.attempts?.map((a) => [a.question_id, a]));
  for (const a of attempts) records.set(a.question_id, a);
  for (const { question_id, module, is_correct, time_spent } of merged.values()) {
    if (typeof is_correct !== "boolean") continue;
    const original = records.get(question_id);
    records.set(question_id, {
      question_id, module: module || original?.module, is_correct, time_spent: time_spent ?? original?.time_spent,
    });
  }
  const batch = {
    report_id,
    practiced_at: practiced_at || prior?.practiced_at,
    items: [...merged.values()],
    attempts: [...records.values()],
    keypoint_stats: keypoint_stats.length
      ? keypoint_stats.map((s) => ({ ...s, time: s.time ?? 0 }))
      : prior?.keypoint_stats || [],
  };
  if (JSON.stringify(batch) === JSON.stringify(prior)) return;
  await storage.set({
    [key]: { batch, revision: crypto.randomUUID(), updated: Date.now() },
  });
}

async function pending() {
  const store = await storage.get(null);
  const entries = Object.entries(store).filter(([key]) => key.startsWith(PREFIX));
  return entries.map(([, value]) => value);
}

async function handle(message) {
  if (message.action === "enqueue") {
    await enqueue(message.batch);
  } else if (message.action === "ack") {
    const key = PREFIX + message.report_id;
    const entry = (await storage.get(key))[key];
    if (entry && entry.revision === message.revision) await storage.remove(key);
  } else {
    // 旧版只有一份快照。先持久化到新队列，再删除旧键，中断后可安全重试。
    const legacy = await storage.get(["gk_captured", "gk_keypoint_stats"]);
    const items = legacy.gk_captured || [];
    const keypoint_stats = legacy.gk_keypoint_stats || [];
    if (items.length || keypoint_stats.length) {
      await enqueue({ items, keypoint_stats });
      await storage.remove(["gk_captured", "gk_keypoint_stats", "gk_updated"]);
    }
  }
  const entries = await pending();
  const count = entries.reduce((sum, { batch }) => sum + (batch.attempts || batch.items).length, 0);
  await chrome.action.setBadgeText({ text: count ? String(count) : "" });
  return message.action === "pending" ? entries : undefined;
}

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (!["enqueue", "ack", "pending"].includes(message.action)) return;
  writes = writes.then(() => handle(message)).then(
    (entries) => respond({ ok: true, entries }),
    (error) => respond({ ok: false, error: error.message })
  );
  return true;
});
