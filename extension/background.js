// background.js —— MV3 service worker。
// 目前逻辑较轻：安装时初始化默认配置，并在图标上显示已捕获题数的角标。

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get("gk_api_base", (store) => {
    if (!store.gk_api_base) {
      chrome.storage.local.set({ gk_api_base: "http://localhost:8000" });
    }
  });
});

// 监听捕获数量变化，更新扩展图标角标
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.gk_captured) return;
  const items = changes.gk_captured.newValue || [];
  const text = items.length > 0 ? String(items.length) : "";
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color: "#4f46e5" });
});
