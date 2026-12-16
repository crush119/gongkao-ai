import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const sample = JSON.parse(read("../backend/tests/fenbi_sample.json"));
const [first, second] = sample.solutions;
const report = {
  userAnswers: {
    [first.globalId]: { id: first.id, answer: { choice: "2" }, status: 1, time: 0 },
    [second.globalId]: { id: second.id, status: -1, time: 15 },
  },
  subReports: [{ courseReports: [{ details: [
    { name: "成语", questionCount: 2, correctCount: 1, time: 15 },
  ] }] }],
};

// Chrome 源码原样在独立上下文执行，模拟存储和消息的 JSON 序列化。
function browser(initial = {}) {
  const store = structuredClone(initial);
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const keys = (k) => k == null ? Object.keys(store) : [].concat(k);
  const local = {
    get: async (k) => copy(Object.fromEntries(keys(k).map((key) => [key, store[key]]))),
    set: async (data) => Object.assign(store, copy(data)),
    remove: async (k) => keys(k).forEach((key) => delete store[key]),
  };
  const storage = { local, onChanged: { addListener() {} } };
  let receive;
  const sendMessage = (msg) => new Promise((resolve) =>
    receive(copy(msg), {}, (value) => resolve(copy(value))));
  runInNewContext(read("background.js"), {
    TextEncoder, crypto: webcrypto,
    chrome: { storage, action: { setBadgeText() {} },
      runtime: { onMessage: { addListener: (fn) => receive = fn } } },
  });
  const pending = async () => (await sendMessage({ action: "pending" })).entries;
  let collect;
  function tab() {
    const window = { addEventListener: (_, fn) => window.receive = fn };
    const chrome = { runtime: { sendMessage, onMessage: { addListener: (fn) => collect = fn } } };
    runInNewContext(read("question-merger.js") + "\n" + read("content.js"), {
      window, chrome, console, document: {},
    });
    return (payload) => window.receive({
      source: window, data: { __gk_source: "fenbi-intercept", payload: { code: 1, data: payload } },
    });
  }
  const requests = [];
  async function popup(onPost) {
    const api = read("popup.html").match(/id="api"[^>]*value="([^"]+)"/)[1];
    const elements = { api: { value: api } };
    const document = { getElementById: (key) => elements[key] ??= {
      addEventListener: (event, listener) => elements[key][event] = listener,
    } };
    const chrome = { storage, runtime: { sendMessage }, tabs: {
      query: async () => [{ id: 42, url: "https://www.fenbi.com/spa/tiku/report/" }],
      sendMessage: (_, msg) => new Promise((resolve) => collect(msg, {}, resolve)),
    } };
    const fetch = async (url, options) => {
      const data = JSON.parse(options.body);
      requests.push({ url, data });
      const response = await onPost?.(data);
      const saved = data.items.length;
      return response ?? { ok: true, json: async () =>
        ({ received: saved, saved, skipped: 0, diagnosed: 0, diagnosis_failed: 0,
          report_id: data.report_id, accepted_attempts: data.attempts.length }) };
    };
    await runInNewContext(read("popup.js"), { chrome, document, fetch, URL });
    return elements;
  }
  return { store, tab, requests, popup, pending };
}

test("报告先到、分批题目、重复报告只登记一次，错题详情和全部作答分开", async () => {
  const b = browser();
  const capture = b.tab();
  await capture(report);
  await capture({ ...sample, solutions: [first] });
  const [{ batch: partial }] = await b.pending();
  assert.equal(partial.items.length, 1);
  assert.equal(partial.attempts.length, 2);
  await capture({ ...sample, solutions: [second] });
  const [{ revision }] = await b.pending();
  await capture(report);
  const entries = await b.pending();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].revision, revision);
  const ui = await b.popup();
  assert.equal(ui.count.textContent, "2");
  assert.equal(ui.wrongCount.textContent, "1");
  await ui.sync.click();
  assert.equal(b.requests[0].url, "http://localhost:8002/api/questions/sync");
  const { data } = b.requests[0];
  assert.equal(data.report_id, partial.report_id);
  assert.match(data.report_id, /^fenbi:sha256:[0-9a-f]{64}$/);
  assert.equal("practiced_at" in data, false);
  assert.equal(data.keypoint_stats[0].question_count, 2);
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].question_id, second.globalId);
  assert.equal(data.attempts.length, 2);
  assert.deepEqual(data.attempts.find((a) => a.question_id === first.globalId), {
    question_id: first.globalId, module: "言语理解", is_correct: true, time_spent: 0,
  });
  assert.equal((await b.pending()).length, 0);
  assert.equal(ui.sync.disabled, true);
  // 重新打开同一报告，颠倒题目顺序仍给出相同的重试标识。
  const again = b.tab();
  await again({ ...sample, solutions: [second, first] });
  await again(report);
  assert.equal((await b.pending())[0].batch.report_id, data.report_id);
});

test("不同报告跨页保存，确认旧版本时保留同时到达的更新和新报告", async () => {
  const b = browser({ gk_api_base: "http://localhost:8001" });
  const a = b.tab(), c = b.tab();
  await Promise.all([a(sample), c(sample)]);
  await Promise.all([a({ ...report, reportId: 43 }), c({ ...report, reportId: 44 })]);
  const ui = await b.popup(async (data) => {
    if (b.requests.length === 1) {
      const id = data.report_id.split(":")[1];
      await a({ ...report, reportId: id, endTime: "2025-01-02T08:00:00+08:00" });
      await c({ ...report, reportId: 45 });
    }
  });
  assert.equal(ui.count.textContent, "4");
  assert.equal(ui.api.value, "http://localhost:8001");
  ui.wrongOnly.checked = false;
  await ui.sync.click();
  assert.equal(b.requests.length, 2);
  assert.equal(b.requests[0].data.items.length, 2);
  const entries = await b.pending();
  assert.equal(entries.length, 2);
  const updated = entries.find((e) => e.batch.report_id === b.requests[0].data.report_id);
  assert.equal(updated.batch.practiced_at, "2025-01-02T00:00:00.000Z");
  assert(entries.some((e) => e.batch.report_id === "fenbi:45"));
});

test("旧版缓存升级后失败保留，重试成功后才清除并显示诊断失败", async () => {
  const b = browser({
    gk_captured: [{ id: 0, content: "旧题", is_correct: false }],
    gk_keypoint_stats: [{ name: "成语", question_count: 1, correct_count: 0, time: null }],
  });
  const ui = await b.popup((data) => b.requests.length === 1 ? { ok: false, status: 503 } :
    { ok: true, json: async () =>
      ({ received: 1, saved: 1, skipped: 0, diagnosed: 0, diagnosis_failed: 1,
        report_id: data.report_id, accepted_attempts: 1 }) });
  assert.equal(ui.count.textContent, "1");
  assert.equal("gk_captured" in b.store, false);
  await ui.sync.click();
  assert.equal((await b.pending()).length, 1);
  assert.match(ui.status.textContent, /503/);
  await ui.sync.click();
  assert.deepEqual(b.requests[1], b.requests[0]);
  assert.equal(b.requests[1].data.keypoint_stats[0].time, 0);
  assert.equal(b.requests[1].data.items[0].question_id, "0");
  assert.equal((await b.pending()).length, 0);
  assert.match(ui.status.textContent, /1 道诊断失败/);
});

test("全对练习也会提交作答，未知判定不当作错题", async () => {
  const b = browser();
  const a = b.tab();
  await a(sample);
  await a({ userAnswers: { [first.globalId]: { status: 1 }, [second.globalId]: { status: 0 } } });
  const ui = await b.popup();
  await ui.sync.click();
  assert.equal(b.requests[0].data.items.length, 0);
  assert.equal(b.requests[0].data.attempts.length, 1);
  assert.equal(b.requests[0].data.attempts[0].is_correct, true);
});

test("同步成功后同页重复响应不重入，手动重新抓取可恢复该练习", async () => {
  const b = browser();
  const a = b.tab();
  await a({ ...sample, ...report, reportId: 1 });
  const ui = await b.popup();
  await ui.sync.click();
  await a({ ...sample, ...report, reportId: 1 });
  assert.equal((await b.pending()).length, 0);
  await ui.refresh.click();
  assert.equal((await b.pending())[0].batch.report_id, "fenbi:1");
  assert.equal(ui.sync.disabled, false);
});

test("报告统计先同步，缺失题干稍后以相同报告 ID 追加", async () => {
  const b = browser();
  const a = b.tab();
  await a(report);
  const ui = await b.popup();
  assert.equal(ui.count.textContent, "2");
  assert.match(ui.missing.textContent, /2 道/);
  await ui.sync.click();
  const partial = b.requests[0].data;
  assert.deepEqual(partial.items, []);
  assert.equal(partial.attempts.length, 2);
  assert.equal(partial.attempts.find((q) => q.question_id === first.globalId).time_spent, 0);
  assert.equal("identity" in partial, false);
  assert.equal((await b.pending()).length, 0);
  await a(sample);
  const again = await b.popup();
  assert.equal(again.missing.textContent, "");
  await again.sync.click();
  const complete = b.requests[1].data;
  assert.equal(complete.report_id, partial.report_id);
  assert.equal(complete.attempts.length, 2);
  assert.deepEqual(complete.items.map((q) => q.question_id), [second.globalId]);
});

test("旧回执、报告 ID 不符、作答数不符均保留批次", async () => {
  const b = browser();
  await b.tab()({ ...report, reportId: 7 });
  const replies = [{}, { report_id: "fenbi:8", accepted_attempts: 2 },
    { report_id: "fenbi:7", accepted_attempts: 1 }];
  const ui = await b.popup(() => replies.length ? { ok: true, json: async () =>
    ({ received: 0, saved: 0, skipped: 0, diagnosed: 0, ...replies.shift() }) } : undefined);
  for (let i = 0; i < 3; i++) {
    await ui.sync.click();
    assert.match(ui.status.textContent, /后端未确认/);
    assert.equal((await b.pending()).length, 1);
  }
  await ui.sync.click();
  assert.equal((await b.pending()).length, 0);
});
