# 粉笔数据抓取集成说明

本文档固化粉笔网（fenbi.com）练习报告接口的**真实数据结构**与插件的抓取/解析逻辑，
方便后续维护。题目样本见 `backend/tests/fenbi_sample.json`，报告字段节选见
`backend/tests/test_fenbi_extract.mjs`。

---

## 1. 使用方式

1. Edge/Chrome 打开 `edge://extensions` 或 `chrome://extensions` → 开启开发者模式 → 加载 `extension/` 目录。
2. 登录粉笔网，进入**练习历史**：`https://www.fenbi.com/spa/tiku/report/profile/xingce/xingce/history`
3. 随机点开一次练习，进入它的**报告页**。这个报告页会一次性提供：
   - 每道题的题干、选项、正确答案、官方解析、知识点、出处
   - 你的作答选项、对错、每题用时
   - 按知识点的正确率树（弱项雷达数据源）
4. 点插件图标，查看「待同步作答 / 其中错题」。默认勾选「仅保存错题详情」，确认后端地址后点「同步至 AI 错题本」。新安装默认使用 `http://localhost:8002`，升级保留原来保存的地址。
5. 打开前端 `http://localhost:3000` 看错题本、工作台、知识点弱项雷达。

> 请先升级后端，再更新插件并刷新已打开的粉笔页。同步历史时逐个点开报告页，插件会把已判定的作答按练习分别保存在本机。打开多个标签页也可以。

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
`question-merger.js` 将题目和报告分开保存，优先按 globalId 匹配报告，再尝试数字 id。
报告先到时，插件会先保存已判定的作答。只有带题干的记录会作为题目详情入库。弹窗会提示缺少题干的作答数。即使先同步了作答，后续补齐的题目也能以相同的练习 ID 再次同步。

---

## 5. 同步与重试

`background.js` 将每次练习保存在独立的 `gk_batch:<report_id>` 键下。知识点统计取本次报告的快照。重复打开报告会更新快照，同名知识点在不同报告间的累计由后端负责。旧版未发出的题目与知识点缓存会在打开弹窗时作为一个批次迁入。

弹窗按练习逐次调用 `POST /api/questions/sync`。每个请求包含以下字段。

| 字段 | 内容 |
|---|---|
| `report_id` | 优先取 `reportId`、`userExerciseId`、`exerciseId`。缺失时使用按题目 ID 排序的答案、对错、用时和练习时间的 SHA-256 指纹 |
| `practiced_at` | 从 `endTime`、`finishTime` 或 `submitTime` 读取。支持秒、毫秒时间戳及带时区日期，无法确认时省略 |
| `attempts` | 所有已判定作答，仅发送题目 ID、模块、对错和用时。全对练习也会发送 |
| `items` | 题目详情，默认只含错题，用 `question_id` 对应作答记录，优先用 `globalId` |
| `keypoint_stats` | 该报告的知识点叶节点统计 |
| `auto_diagnose` | 是否对新入库的错题调用 AI 诊断 |

后台仅在后端确认报告 ID（`report_id`）、作答数（`accepted_attempts`）和题目详情数后移除该批次的对应版本。旧版后端缺少确认字段时，本地会保留待同步数据。同步期间更新的练习也会保留。请求失败时再点同步即可。题目已保存而 AI 诊断失败时，在错题本重试诊断。要重新发送同一份练习，可回到报告页点击「重新抓取当前页」。

## 6. 已知局限

- **一个报告页 = 一次练习**：批量同步历史需逐个点开报告页。
- 若粉笔改版调整字段名，需对照本文档更新 `content.js` 里对应的解析函数。
- 同时缺少练习 ID 和时间时，题目、作答、对错、用时完全相同的两次练习无法区分。
- 题目详情与作答通过 ID 对应。缺少题干时请等页面加载或刷新报告页。页面上的统计文字不作为题干导入。
- 只读取作答报告随附的知识点统计。无法与作答关联的独立统计响应会跳过。

---

## 7. 验证

纯逻辑（不依赖浏览器）的解析函数有测试覆盖：

```bash
node backend/tests/test_fenbi_extract.mjs
node extension/test_merge.mjs
node extension/test_sync.mjs
```

同步回归测试在 Node 中加载插件实际脚本，用模拟的 Chrome 存储、消息和 HTTP 响应验证跨页保存、重复报告、全对练习、旧版缓存迁移、失败重试与手动重新抓取。
