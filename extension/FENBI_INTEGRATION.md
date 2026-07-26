# 粉笔数据抓取集成说明

本文档固化粉笔网（fenbi.com）练习报告接口的**真实数据结构**与插件的抓取/解析逻辑，
方便后续维护。所有结构均来自真实抓包样本（见 `backend/tests/fenbi_sample.json`）。

---

## 1. 使用方式

1. Edge/Chrome 打开 `edge://extensions` 或 `chrome://extensions` → 开启开发者模式 → 加载 `extension/` 目录。
2. 登录粉笔网，进入**练习历史**：`https://www.fenbi.com/spa/tiku/report/profile/xingce/xingce/history`
3. 随机点开一次练习，进入它的**报告页**。这个报告页会一次性提供：
   - 每道题的题干、选项、正确答案、官方解析、知识点、出处
   - 你的作答选项、对错、每题用时
   - 按知识点的正确率树（弱项雷达数据源）
4. 点插件图标 → 查看「已捕获 / 其中错题」→ 勾选「只同步错题」（默认开）→ 点「同步至 AI 错题本」。
5. 打开前端 `http://localhost:3001` 看错题本、工作台、知识点弱项雷达。

> 注意：每次练习是一个独立报告页。想批量同步历史，逐个点开报告页即可，插件会自动累积。

---

## 2. 页面与接口

- **练习历史列表页**：`www.fenbi.com/spa/tiku/report/profile/xingce/xingce/history`
- **报告页**：点开某次练习后进入，SPA 前端。
- 域名可能是 `www.fenbi.com` 或 `spa.fenbi.com`，manifest 用 `*://*.fenbi.com/*` 全覆盖。
- 数据来自页面 XHR/fetch 接口的 JSON 响应。插件用 `injected.js` 注入主世界拦截
  `fetch` / `XMLHttpRequest`，把关心的接口响应通过 `postMessage` 转给 `content.js`。
- 拦截 URL 关键词（`injected.js` 的 `isInteresting`）：
  `questions | solutions | exercises? | report | sheet | userAnswers | universal`

---

## 3. 真实数据结构

### 3.1 解析接口（题目 + 正确答案 + 解析）

顶层可能裸露，也可能包在 `{ code, data, msg }` 里（`unwrap` 负责拆壳）。

```jsonc
{
  "name": "专项智能练习（逻辑填空）",   // 练习名，括号内是细分题型
  "solutions": [
    {
      "id": 18643678,                  // 数字 id
      "globalId": "3_1_houmu",         // 全局 id，报告接口用它做 key
      "content": "<p>...题干 HTML...</p>",
      "accessories": [
        { "type": 101, "options": ["选项A文本", "选项B文本", "..."] }  // 纯字符串，无 ABCD 前缀
      ],
      "solution": "<p>...解析 HTML...</p>",
      "source": "2026年天津市...《行测》第29题",   // 题目出处
      "keypoints": [ { "id": 784232, "name": "词的辨析-搭配对象" } ],
      "correctAnswer": { "choice": "2", "type": 201 }   // choice 是字符串下标："2"→C，"0,2"→AC
    }
  ]
}
```

### 3.2 报告接口（你的作答 + 对错 + 用时 + 知识点正确率）

```jsonc
{
  "code": 1,
  "msg": "SUCCESS",
  "data": {
    "name": "专项智能练习（逻辑填空）",
    "userAnswers": {
      "3_1_houmu": {                    // key = globalId
        "id": 18643678,                 // 也带数字 id
        "answer": { "choice": "2", "type": 201 },  // 你的作答，choice 下标（嵌套一层！）
        "status": 1,                    // 1=做对，-1=做错
        "scoreRate": 1.000,             // 1=对，0=错
        "time": 7                       // 该题用时（秒）
      }
    },
    "subReports": [
      {
        "courseReports": [
          {
            "details": [                // 知识点正确率树
              {
                "name": "言语理解与表达", "questionCount": 15, "correctCount": 9, "time": 679,
                "children": [
                  {
                    "name": "逻辑填空", "questionCount": 15, "correctCount": 9,
                    "children": [
                      { "name": "成语填空", "questionCount": 6, "correctCount": 3, "time": 217, "children": [] }
                      // ... 叶子节点（children 为空）才是最细知识点，取叶子避免父子重复计数
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]
  }
}
```

---

## 4. 关键解析规则（`content.js`）

| 处理 | 函数 | 说明 |
|------|------|------|
| 拆壳 `{code,data,msg}` | `unwrap` | 报告接口外层包壳，先剥掉 |
| 题目抽取 | `extractFromApi` | 遍历 `solutions[]`，输出题干/选项/正确答案/解析/知识点/出处/模块 |
| 选项下标→字母 | `normalizeOptions` | `options[0]`→A，`options[1]`→B... |
| 答案下标→字母 | `choiceToLetters` | `"2"`→C，`"0,2"`→AC；**能递归进 `answer.choice`**（报告接口嵌套） |
| 你的作答 | `extractAnswers` | 从 `userAnswers[gid].answer.choice` 取，globalId 和数字 id 都登记 |
| 对错状态 | `extractCorrectness` | `status===1` 或 `scoreRate>=1` 判对 |
| 每题用时 | `extractTimes` | 取 `userAnswers[gid].time`（秒） |
| 知识点正确率 | `extractKeypointStats` | 深度遍历 `subReports` 树，**只取叶子**，避免重复计数 |
| 细分题型→六大模块 | `toStandardModule` | "逻辑填空"→"言语理解"，看板/统计按六大模块分组 |

### 跨接口合并

题目（解析接口）与作答/对错/用时（报告接口）**来自不同请求、先后到达**。
`content.js` 的 `capturedMap` 按题目 id 索引，`mergeCaptured` 用 id / globalId 归并；
先到的对错会作为占位记录暂存（`reconcilePlaceholders` 在题目到达后并入）。

---

## 5. 已知局限

- **一个报告页 = 一次练习**：批量同步历史需逐个点开报告页。
- 若粉笔改版调整字段名，需对照本文档更新 `content.js` 里对应的解析函数。
- DOM 兜底（`scrapeDom`）仅在接口拦截完全失败时启用，字段较少，仅保底。

---

## 6. 验证

纯逻辑（不依赖浏览器）的解析函数有测试覆盖：

```bash
node backend/tests/test_fenbi_extract.mjs
```

覆盖：选项/答案下标转字母、知识点提取、模块映射、跨接口对错合并、作答选项+用时提取。
