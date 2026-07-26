// injected.js —— 运行在页面主世界，改写 fetch / XMLHttpRequest，
// 把粉笔题目相关接口的 JSON 响应转发给 content script。
//
// content script 处于隔离世界，拿不到页面真正的 window.fetch，
// 因此拦截逻辑必须注入到主世界执行。

(function () {
  "use strict";

  // 防重复注入：manifest 主世界注入与 content.js 动态注入可能都触发，
  // 有了这个标记就只装一次钩子，避免 fetch/XHR 被包裹两层。
  if (window.__gk_injected) return;
  window.__gk_injected = true;
  // 用 console.log（Info 级别，默认可见）；console.debug 默认被 Console 过滤掉。
  console.log("%c[考公AI] 接口拦截已就位", "color:#4f46e5;font-weight:bold");

  // 只关心可能包含题目/解析的接口，减少噪音
  function isInteresting(url) {
    if (!url) return false;
    return (
      /questions?|solutions?|static\/solution|exercises?|report|sheet|userAnswers|answers|universal\/questions|api\/.*question/i.test(
        url
      )
    );
  }

  function forward(url, payload) {
    try {
      console.log("[考公AI] 命中接口，转发数据:", url);
      window.postMessage(
        { __gk_source: "fenbi-intercept", url, payload },
        window.location.origin
      );
    } catch (e) {
      console.log("[考公AI] 转发失败:", e);
    }
  }

  // ---- 拦截 fetch ----
  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await origFetch.apply(this, args);
    try {
      const url = typeof args[0] === "string" ? args[0] : args[0]?.url;
      // 诊断：打印所有 fetch 请求，方便确认报告接口的真实 URL
      console.log("[考公AI] fetch:", url);
      if (isInteresting(url)) {
        // clone 避免消费掉业务侧的 body。粉笔响应 content-type 未必是 json，
        // 所以读成文本再尝试 JSON.parse（与 XHR 路径一致）。
        res
          .clone()
          .text()
          .then((text) => {
            const data = tryParseJson(text);
            if (data) forward(url, data);
            else console.log("[考公AI] fetch 非 JSON（可能是 HTML），跳过:", url);
          })
          .catch((e) => console.log("[考公AI] fetch 读取失败:", url, e));
      }
    } catch (e) {}
    return res;
  };

  // ---- 拦截 XMLHttpRequest ----
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__gk_url = url;
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("load", function () {
      try {
        // 诊断：打印所有 XHR 请求
        console.log("[考公AI] xhr:", this.__gk_url, "responseType=", this.responseType);
        if (!isInteresting(this.__gk_url)) return;

        // 粉笔的接口 responseType 多为 "text"（甚至 format=html），
        // 但响应体其实是 JSON 文本。所以对 ""/"text" 都尝试 JSON.parse；
        // "json" 直接用 this.response。解析失败就跳过（可能真是 HTML）。
        let data = null;
        let rawText = null;
        if (this.responseType === "json") {
          data = this.response;
        } else {
          rawText = this.responseText;
          if (rawText && typeof rawText === "string") {
            data = tryParseJson(rawText);
          }
        }
        if (data) {
          forward(this.__gk_url, data);
        } else {
          // 诊断：打印响应体开头 400 字符，看清真实格式（HTML？JSON？带前缀？）
          const head =
            rawText != null
              ? String(rawText).slice(0, 400)
              : "(responseType=" + this.responseType + ", 无 responseText, 长度=" +
                (this.response ? String(this.response).length : "?") + ")";
          console.log(
            "%c[考公AI] 未解析为JSON，响应开头:",
            "color:#dc2626;font-weight:bold",
            this.__gk_url,
            "\n>>>",
            head
          );
        }
      } catch (e) {
        console.log("[考公AI] xhr 解析失败:", this.__gk_url, e);
      }
    });
    return origSend.apply(this, args);
  };

  // 尝试把文本解析为 JSON；失败返回 null（可能是 HTML 或其他格式）。
  function tryParseJson(text) {
    const t = text.trim();
    if (!t || (t[0] !== "{" && t[0] !== "[")) return null;
    try {
      return JSON.parse(t);
    } catch (e) {
      return null;
    }
  }
})();
