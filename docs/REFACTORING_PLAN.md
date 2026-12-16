# 考公 AI 智能提分系统（GongKao AI Agent）全栈重构方案

> 本文档基于对当前代码库（`frontend/`、`backend/`、`extension/`）的全面审查编写。
> **分工约定**：前端重构由本方案的 **前端实施章节（Phase F1 / F2）** 主导落地；后端部分仅输出**架构参考与接口契约**，不直接改动后端代码；Chrome 插件部分按需跟进。

---

## 1. 重构背景与总体目标

### 1.1 现状评估

当前项目已形成完整闭环（粉笔插件采集 → FastAPI 入库与统计 → RAG + LLM 单题/模块/多模型诊断 → Next.js 展示），且具备若干良好基础：
- `PracticeReport` / `Attempt` / `ReportKeypoint` 与错题本 `Question` 已完成解耦，清理错题不会破坏练习统计；
- 插件端采用 `MAIN` 世界拦截 + `background.js` 串行队列 + `revision` 幂等确认（ack），数据丢失风险低；
- 后端具备可离线运行的内存 SQLite 回归测试套件。

但在进一步演进中，已暴露出**安全漏洞、前后端契约耦合、长耗时阻塞、状态管理碎片化、代码与资产混放、测试盲区**等结构性问题。

### 1.2 核心重构原则

1. **职责边界清晰**：前后端通过稳定的 REST/TypeScript 契约解耦；**前端重构严格分两阶段**——Phase F1 100% 兼容现有后端 API 即可独立上线，Phase F2 通过前端适配层（Adapter）平滑对接未来后端演进。
2. **安全优先**：消除前端/插件正则 HTML 清洗导致的 XSS 与域名校验绕过，规范后端配置凭据保护。
3. **可维护与可测试**：拆分巨型页面组件，建立清晰的分层（`features/`、`lib/api/`、`components/`），补齐前端自动化测试与静态检查。
4. **渐进式演进**：小步快跑、每步均可独立构建与验证，不做无保护的推倒重写。

---

## 2. 总体架构与职责边界

```mermaid
flowchart LR
    EXT["Chrome 插件 (extension/)"] -->|POST /api/questions/sync| API["Backend API (用户另行规划)"]
    subgraph FE["Frontend (Next.js App Router — 本次负责重构)"]
        UI["Pages & Feature Views"]
        QUERY["Data Layer (TanStack Query / Hooks)"]
        ADAPTER["API Client & Contract Adapter (lib/api/)"]
        SAFE["Safe RichText & Domain Utils"]
        UI --> QUERY --> ADAPTER
        UI --> SAFE
    end
    ADAPTER -->|HTTP JSON / SSE| API
```

### 2.1 分工矩阵

| 子系统 | 归属 | 本次策略 |
|---|---|---|
| `frontend/` | **本次主导重构** | 立即执行 Phase F1（零后端改动依赖）；在 API 适配层预留 Phase F2 扩展点 |
| `backend/` | **用户另有规划** | 本文档第 4、5 章提供接口契约清单与后端重构参考建议，不改动后端代码 |
| `extension/` | 后续可选跟进 | 本文档第 6 章给出模块化与去重建议，保持与现有同步协议兼容 |

---

## 3. 前端详细重构方案（核心落地部分）

### 3.1 前端现状问题清单

| 类别 | 位置 | 具体问题 | 优先级 |
|---|---|---|---|
| **安全漏洞 (XSS)** | `frontend/app/mistakes/page.tsx:47-62` | `RichText` 使用两步正则清洗 HTML 后写入 `dangerouslySetInnerHTML`，`<im<b>g src=x onerror=...>` 可绕过清洗；域名正则 `/^https?:\/\/[\w.-]*(fb\|fenbi\|fenbike)/i` 可被 `fb.evil.com` 绕过 | **P0** |
| **死代码 / 功能缺失** | `frontend/app/settings/page.tsx:251-258` | `handleToggleEnabled` 已实现但未绑定到任何 UI 按钮，用户无法在界面启用/禁用多模型配置 | **P1** |
| **组件臃肿** | `frontend/app/settings/page.tsx`（491 行）<br>`frontend/app/mistakes/page.tsx`（394 行） | 单文件承载表单状态、业务逻辑、弹窗确认、列表与详情渲染（`SettingsPage` 含近 20 个 `useState`） | **P1** |
| **错题本查询体验割裂** | `frontend/app/mistakes/page.tsx`<br>`frontend/app/mistakes/use-question-page.ts` | 先按全量分页取 50 条再在前端按「模块 → 题型」分组，导致同一模块被切碎到不同页；后端 `GET /api/questions` 已支持 `module` 筛选，但前端未暴露筛选控件，也无关键词检索或诊断状态过滤 | **P1** |
| **加载态缺陷** | `frontend/components/keypoint-radar.tsx:41-69` | 请求尚未返回时 `data` 为 `null` 导致 `n === 0`，直接误显「暂无知识点数据」 | **P1** |
| **数据获取与错误处理脆弱** | `frontend/lib/api.ts` 及各页面 | 各页手写 `useEffect + fetch + reload()`，无缓存、无统一错误类型（`ApiError`）、无请求超时控制；`diagnose`/`createQuestion` 入参使用 `Record<string, unknown>` 丢失类型约束；大量依赖原生 `window.confirm()` | **P1** |
| **导航与页面壳体验不足** | `frontend/app/layout.tsx` | 导航项无当前路由高亮；缺少全局 `error.tsx` / `loading.tsx` / `not-found.tsx`；已配置 `.dark` CSS 变量却无主题切换入口 | **P2** |
| **冗余依赖与未闭环能力** | `frontend/package.json`<br>`frontend/lib/api.ts` | 安装了未使用的 `recharts`（两张图均为手写 SVG）；缺少 `eslint` 依赖导致 `npm run lint` 无法直接运行；`api.weakness()` 与 `api.createQuestion()` 处于悬空死代码状态；`/upload` 缺少结构化录入与自定义提示词支持 | **P2** |
| **历史记录仅存浏览器** | `frontend/app/diagnosis/use-diagnosis-history.ts` | 模块诊断历史仅存 `localStorage`，跨设备丢失且受配额限制（需配合 Phase F2 后端持久化） | **P2** |
| **工程与测试空白** | `frontend/` 全局 | 零单元/组件测试；`app/diagnosis/*` 为 CRLF 换行而其余文件为 LF；README 默认端口写 8001 而 `api.ts` 实际默认 8002 | **P2** |

---

### 3.2 目标目录结构

保持 Next.js App Router 路由路径不变（`/`、`/mistakes`、`/diagnosis`、`/upload`、`/settings`），将页面文件瘦身为薄组装层，业务逻辑按领域下沉到 `features/` 与 `lib/`：

```text
frontend/
├── app/
│   ├── layout.tsx                   # 壳布局（挂载 Providers、SidebarNav）
│   ├── error.tsx                    # 全局客户端错误边界
│   ├── loading.tsx                  # 全局路由过渡骨架屏
│   ├── not-found.tsx                # 404 页面
│   ├── page.tsx                     # 工作台（薄页面入口）
│   ├── mistakes/page.tsx            # 错题本（薄页面入口）
│   ├── diagnosis/page.tsx           # 模块诊断（薄页面入口）
│   ├── upload/page.tsx              # 录入/诊断（薄页面入口）
│   └── settings/page.tsx            # 模型设置（薄页面入口）
├── components/
│   ├── layout/
│   │   ├── app-shell.tsx            # 侧边栏 + 移动端顶栏 + 路由高亮
│   │   └── theme-toggle.tsx         # 浅色/深色主题切换（复用已有 .dark 变量）
│   ├── shared/
│   │   ├── rich-text.tsx            # 安全富文本渲染（无 dangerouslySetInnerHTML）
│   │   ├── confirm-dialog.tsx       # 替代原生 window.confirm 的可访问确认框
│   │   ├── empty-state.tsx          # 统一空状态/错误提示/重试卡片
│   │   ├── page-header.tsx          # 统一页面标题与副标题栏
│   │   └── diagnosis-card.tsx       # 单题 AI 诊断结果卡片
│   └── ui/                          # 基础原子 UI（button/card/badge/input/select/textarea/skeleton/dialog/switch/tabs）
├── features/
│   ├── dashboard/
│   │   ├── dashboard-view.tsx       # 工作台聚合视图
│   │   ├── stat-cards.tsx           # 指标卡
│   │   ├── module-stats-table.tsx   # 各模块表现表
│   │   ├── trend-chart.tsx          # 14 天错题率趋势图（优化交互提示）
│   │   ├── keypoint-radar.tsx       # 知识点弱项雷达（含骨架屏与加载态）
│   │   └── weakness-panel.tsx       # AI 弱项总结与一周提分计划（按需触发 /api/analytics/weakness）
│   ├── mistakes/
│   │   ├── mistakes-view.tsx        # 错题本主视图（左右分栏 + 筛选条）
│   │   ├── filter-bar.tsx           # 模块筛选、仅看错题、诊断状态/本地搜索
│   │   ├── question-tree.tsx        # 模块 → 题型折叠树 + 模块清空确认
│   │   ├── question-detail.tsx      # 题目详情、选项、官方解析、自定义提示词诊断
│   │   ├── question-utils.ts        # parseOptions / subTypeOf / groupQuestions 纯函数
│   │   └── hooks.ts                 # useQuestions / useDiagnoseQuestion / useDeleteQuestion
│   ├── diagnosis/
│   │   ├── diagnosis-view.tsx       # 模块综合/多模型/批量诊断主视图
│   │   ├── diagnosis-controls.tsx   # 模块选择、多模型开关、自定义提示词
│   │   ├── diagnosis-results.tsx    # 报告详情、多模型独立结果折叠面板、批量结果卡
│   │   ├── history-repository.ts    # 历史记录仓储接口（F1: LocalStorage 实现；F2: 切换 Backend API 实现）
│   │   └── use-diagnosis-history.ts # 基于仓储接口的 Hook
│   ├── upload/
│   │   ├── upload-view.tsx          # 录入/诊断主视图
│   │   ├── text-upload-form.tsx     # 粘贴纯文本模式（保留防重复入库重试逻辑）
│   │   └── structured-upload-form.tsx # 结构化录入模式（对接 POST /api/questions）
│   └── settings/
│       ├── settings-view.tsx        # 设置主视图
│       ├── primary-model-card.tsx   # 主模型配置（保存/拉取模型/测试连接）
│       ├── multi-model-section.tsx  # 多模型配置列表（含启用/禁用开关、测试、编辑、删除）
│       └── model-config-form.tsx    # 新增/编辑模型配置表单（独立状态与校验）
├── lib/
│   ├── api/
│   │   ├── client.ts                # 底层 fetch 封装（ApiError、超时、AbortSignal、鉴权头预留）
│   │   ├── questions.ts             # 错题领域 API
│   │   ├── agent.ts                 # 诊断领域 API
│   │   ├── analytics.ts             # 统计/雷达/弱项 API
│   │   ├── settings.ts              # 主模型 & 多模型设置 API
│   │   └── index.ts                 # 统一导出
│   ├── query/
│   │   ├── provider.tsx             # TanStack Query Provider（默认重试/staleTime 策略）
│   │   └── keys.ts                  # 集中管理 QueryKey，确保增删诊断后自动精确失效
│   ├── security/
│   │   └── rich-text-parser.ts      # 纯函数安全 HTML/图片解析器（高覆盖单测）
│   ├── types.ts                     # 与后端契约严格对齐的 TypeScript 类型（消除 Record<string, unknown>）
│   └── utils.ts                     # 通用格式化（百分比、时间、类名合并）
└── tests/                           # Vitest + Testing Library 自动化测试
    ├── setup.ts
    ├── security/rich-text-parser.test.ts
    ├── features/mistakes/question-utils.test.ts
    ├── features/diagnosis/history-repository.test.ts
    └── lib/api-client.test.ts
```

---

### 3.3 核心模块设计细则

#### 1. 安全富文本组件（彻底修复 P0 XSS）
- 文件：`lib/security/rich-text-parser.ts` + `components/shared/rich-text.tsx`
- 设计方案：
  1. **绝不使用 `dangerouslySetInnerHTML`**；
  2. 将输入字符串按 `<img ...>` 标记与纯文本切片，其余 HTML 标签一律按纯文本剥离（使用标准状态机/单遍解析，避免多遍正则拼接复活标签），并对常见 HTML 实体（`&nbsp;`、`&lt;`、`&gt;`、`&amp;`、`&quot;`）做安全解码；
  3. 对提取出的图片 `src`，强制用 `new URL(src)` 解析，仅放行 `protocol` 为 `http:` / `https:` 且 `hostname` 严格匹配白名单后缀的域名：
     - `fenbi.com` / `*.fenbi.com`
     - `fbstatic.cn` / `*.fbstatic.cn`
     - `fenbike.com` / `*.fenbike.com`
     - `fbcontent.cn` / `*.fbcontent.cn`
     - （支持通过 `NEXT_PUBLIC_ALLOWED_IMAGE_HOSTS` 环境变量追加自定义域名）
  4. 渲染为 React 元素数组：`<span>{text}</span>` 与 `<img src={validatedUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="inline-block max-h-24 align-middle" />`。

#### 2. API 客户端与数据层重构
- `lib/api/client.ts`：
  - 定义强类型 `ApiError(status, detail, url)`，区分网络错误、超时错误、HTTP 4xx/5xx；
  - 对普通查询默认设置 `15s` 超时，对单题/模块/批量/多模型 LLM 接口设置可配置长超时（如 `180s`–`300s`）并支持 `AbortSignal` 取消；
  - 预留可选 `Authorization: Bearer <token>` 请求头钩子（配合后端未来加鉴权）；
  - 全部入参强类型化（如 `DiagnoseRequest`、`QuestionCreateRequest`），消除 `Record<string, unknown>`。
- 数据获取（TanStack Query）：
  - 集中管理 `queryKeys`（`dashboard`、`radar`、`questions.list(filters)`、`settings.primary`、`settings.models`）；
  - 当执行**删除错题、清空模块、触发单题诊断、新增错题、修改模型配置**时，自动 `invalidateQueries` 对应缓存，保证工作台/错题本/模块诊断的多模型可用状态始终一致；
  - `KeypointRadar` 与 `DashboardView` 独立呈现加载骨架屏与错误重试按钮，消除空状态误闪烁。

#### 3. 各页面具体改进（Phase F1：完全兼容现有后端）

| 页面 | Phase F1 具体改造点 | 使用的现有后端接口 |
|---|---|---|
| **全局布局 (`/`)** | 抽出 `AppShell` 客户端侧边栏，基于 `usePathname()` 高亮当前路由；增加浅色/深色主题切换；新增 `error.tsx` / `loading.tsx` / `not-found.tsx`；用内置 `ConfirmDialog` 替代所有 `window.confirm()` | 无 |
| **工作台 (`/`)** | 保持现有指标卡、14 天趋势图、高频标签、模块表现表与雷达图；修复 `KeypointRadar` 加载态；**新增「AI 弱项诊断与一周计划」按需生成卡片**（点击后调用已存在的 `GET /api/analytics/weakness`，避免进页面自动烧 Token） | `GET /api/analytics/dashboard`<br>`GET /api/analytics/radar`<br>`GET /api/analytics/weakness` |
| **错题本 (`/mistakes`)** | 新增顶部筛选栏：**服务端模块筛选（全部 + 六大模块 + 未分类）**、**仅看错题开关**、**当前页诊断状态筛选（全部/未诊断/已诊断）与关键词过滤**；选中模块后分页不再把同一模块拆散；右侧题目详情支持安全 `RichText`、一键复制题干、查看/重新诊断（保留自定义提示词）；所有破坏性操作改用 `ConfirmDialog` | `GET /api/questions?module=...&only_wrong=...`<br>`GET /api/questions/by-module/{module}`<br>`DELETE /api/questions/by-module/{module}`<br>`DELETE /api/questions/{id}`<br>`POST /api/agent/diagnose` |
| **模块诊断 (`/diagnosis`)** | 拆分操作区、报告渲染区、历史记录区；支持「未分类」或六大模块选择；将历史记录读写抽象为 `DiagnosisHistoryRepository` 接口（F1 默认 `LocalStorageHistoryRepository`，F2 零改动替换成 `ApiHistoryRepository`）；修复 CRLF 换行 | `GET /api/settings/model-configs`<br>`POST /api/agent/module-diagnose`<br>`POST /api/agent/multi-model-diagnose`<br>`POST /api/agent/batch-diagnose` |
| **录入/诊断 (`/upload`)** | 拆为双模式 Tab：**① 纯文本粘贴**（保留已保存防重复入库与重试机制）+ **② 结构化录入**（题干、选项 A-D/动态增删、正确答案、用户答案、所属模块、官方解析，直接调用 `POST /api/questions`）；支持填写可选 `custom_prompt` | `POST /api/questions/text`<br>`POST /api/questions`<br>`POST /api/agent/diagnose` |
| **设置 (`/settings`)** | 拆为主模型卡片、多模型列表、新增/编辑表单三个独立组件；**接通已写好但未绑定的启用/禁用开关（`enabled` toggle）**；表单增加客户端必填与 URL 格式校验；每个多模型行独立的“测试中”加载态与测试结果反馈（不再覆盖全局提示） | `GET/PUT /api/settings`<br>`POST /api/settings/test`<br>`POST /api/settings/models`<br>`CRUD /api/settings/model-configs*` |

#### 4. 依赖与构建治理
- **移除未使用依赖**：卸载 `recharts`（缩减依赖树与打包体积，继续优化纯 SVG 图表以保持零重依赖与高可控性）；
- **新增必要依赖**：
  - 运行时：`@tanstack/react-query`（数据缓存与失效管理）；
  - 开发测试：`vitest`、`@vitejs/plugin-react`、`jsdom`、`@testing-library/react`、`@testing-library/jest-dom`、`eslint`、`eslint-config-next`；
- **新增 NPM Scripts**：
  - `npm run typecheck`（`tsc --noEmit`）
  - `npm run test`（`vitest run`）
  - `npm run lint`（`next lint`）
  - `npm run build`（生产构建验证）

#### 5. Phase F2（前端预留扩展点，待后端新契约就绪后启用）

前端在 Phase F1 中通过清晰的接口边界预留以下能力，等你后端方案定稿后可低成本切换：
1. **诊断历史后端化**：将 `history-repository.ts` 的实现从 `LocalStorage` 切换到 `/api/agent/module-reports`；
2. **异步任务与进度条**：`batch-diagnose` / `multi-model-diagnose` 接口升级为返回 `job_id` 后，接入统一 `useJobProgress(jobId)` Hook（支持 SSE 或轮询进度 + 取消按钮）；
3. **错题本服务端聚合搜索**：接入后端分组计数树 API 与全文检索/诊断状态筛选参数；
4. **统一模型配置表**：若后端合并 `AppConfig` 与 `ModelConfig`，`settings` 页面可收缩为单一模型池管理视图；
5. **鉴权支持**：在 `lib/api/client.ts` 开启 Token 注入与 401 引导登录/配置页。

---

## 4. 前后端 API 契约规范（对接边界）

### 4.1 现有契约清单（Phase F1 前端严格兼容）

前端 Phase F1 **完全依赖以下现有路由与字段结构**，如果你重构后端时保持向后兼容，前端无需任何修改即可直接工作：

| 方法 | 路径 | 关键请求/响应约定 |
|---|---|---|
| `GET` | `/api/analytics/dashboard` | 返回 `today_done / today_wrong / today_wrong_rate / total_questions / total_wrong / notebook_wrong / undated_attempts / weakest_points / module_stats / trend` |
| `GET` | `/api/analytics/radar` | 参数 `min_questions`；返回 `{ keypoints: KeypointStat[], weakest: string[] }` |
| `GET` | `/api/analytics/weakness` | 返回 `{ weakest_modules: string[], summary: string, weekly_plan: string[] }` |
| `GET` | `/api/questions` | 参数 `module / only_wrong / limit / offset`；返回 `Question[]`（内嵌 `diagnosis`） |
| `POST` | `/api/questions` | Query `auto_diagnose`；Body `QuestionCreate`；返回 `Question` |
| `POST` | `/api/questions/text` | Body `{ text, auto_diagnose }`；返回 `Question` |
| `DELETE` | `/api/questions/{id}` | 返回 `{ deleted: number }` |
| `GET` | `/api/questions/by-module/{module}` | 返回 `{ count: number }` |
| `DELETE` | `/api/questions/by-module/{module}` | Query `expected_count`；冲突返回 `409`，成功返回 `{ ok, deleted }` |
| `POST` | `/api/agent/diagnose` | Body `DiagnoseRequest`（`question_id` 或临时 `content`）；返回 `DiagnoseResponse` |
| `POST` | `/api/agent/module-diagnose` | Body `{ module, custom_prompt? }`；返回 `ModuleDiagnoseResponse` |
| `POST` | `/api/agent/multi-model-diagnose` | Body `{ module, custom_prompt? }`；返回 `MultiModelDiagnoseResponse` |
| `POST` | `/api/agent/batch-diagnose` | Body `{ module, custom_prompt? }`；返回 `{ total, diagnosed, failed }` |
| `GET/PUT` | `/api/settings` | 读/写主模型配置（永不返回明文 `api_key`，返回 `key_configured` + `key_masked`） |
| `POST` | `/api/settings/test` | 返回 `{ ok, message, model_used? }` |
| `POST` | `/api/settings/models` | 返回 `{ ok, models: string[], message }` |
| `CRUD` | `/api/settings/model-configs` | `GET / POST / PUT /{id} / DELETE /{id} / POST /{id}/test` |

### 4.2 建议的 V2 演进契约（供你后端改造参考）

1. **统一分页与筛选增强**
   - `GET /api/questions` 增加可选参数：`q`（关键词）、`diagnosed`（`true|false`）、`knowledge_tag`，并提供 `GET /api/questions/summary` 返回按 `module -> sub_type` 聚合的错题总数与未诊断数。
2. **模块诊断报告持久化**
   - `GET /api/agent/module-reports`（分页历史列表）
   - `GET /api/agent/module-reports/{id}`（报告详情）
   - `DELETE /api/agent/module-reports/{id}`（删除单条）
3. **长耗时任务异步化**
   - `POST /api/jobs/batch-diagnose` / `POST /api/jobs/multi-model-diagnose` → 返回 `202 Accepted` `{ job_id, status: "queued" }`
   - `GET /api/jobs/{job_id}` 或 `GET /api/jobs/{job_id}/events`（SSE）→ 返回 `{ status, progress: { total, done, failed }, result?, error? }`
   - `POST /api/jobs/{job_id}/cancel` → 取消任务
4. **统一错误响应结构**
   - 建议规范为 `{ code: string, detail: string, fields?: Record<string, string> }`，向后保留 `detail` 字段即可无痛兼容前端 `ApiError`。

---

## 5. 后端重构参考建议（供你另行规划时参考）

以下仅作技术参考清单，**本次不会直接修改 `backend/` 代码**：

1. **P0 逻辑与安全缺陷修复**
   - `parser_service.py`：`_clean_answer` 先 `.upper()` 再兼容 `A-G`；`parse_text` 去掉 `usr_m` 分支的提前 `continue` 避免丢弃同行的 `correct_answer`。
   - `rag_service.py`：`_match_module_key` 将别名（如「言语理解与表达」）先归一到标准六大模块名；修正 `agent_service.py` 中 `rag_hits` 直接取 `len(hits)` 而非 `split("\n\n")`；接通 `settings.RAG_TOP_K` 与技能 `priority` 权重。
   - `analytics.py`：修正 `_radar_module` 中「对应关系」误归「言语理解」的问题，与 `diagnosis_service.py`、`rag_service.py` 抽成统一的 `taxonomy` 映射模块。
   - `config_service.py` 与 `settings_route.py`：废弃全局 `from app.db.session import engine`，全部改走 `Depends(get_session)`（同时修复 `conftest.py` 内存库 monkeypatch 失效问题）；评估 API Key 加密存储、访问鉴权及 `base_url` SSRF 校验。
2. **LLM 客户端与异步任务重构**
   - `llm_client.py`：迁移至复用的 `httpx.AsyncClient`；细化异常分类（仅对参数不兼容错误降级去掉 `response_format`，401/403/404 立刻抛出，429/5xx 指数退避）；修复 `max(LLM_TIMEOUT, 300.0)` 覆盖配置；修正 `agent.py` 中残留的 `PermissionDenied` 判断；清理 `requirements.txt` 中未使用的 `openai` 并显式锁定 `httpx`。
   - 长耗时诊断改为后台任务表 + 并发信号量限流 + SSE 进度推送。
3. **数据层与知识库工程化**
   - SQLite 启用 `WAL`、`busy_timeout`、`PRAGMA foreign_keys=ON`；引入 Alembic 替代 `_migrate_add_columns()`；`Diagnosis.question_id` 增补 `unique=True`；统一合并 `AppConfig` 与 `ModelConfig`；将 `kb_*.md` 与 `skills/` 迁出 `app/services/` 到独立 `knowledge/` 目录，清理无效的 `kb_*_teachers.md` 死回退代码；模块综合诊断增加 Token 预算并复用已有单题诊断结果。

---

## 6. Chrome 插件重构建议（后续可选）

1. **消除测试代码复制粘贴**：将 `extension/content.js` 中的纯解析逻辑（`extractFromApi`、`extractAnswers`、`extractCorrectness`、`extractKeypointStats`、`choiceToLetters`、`toStandardModule`、`stripHtml`）抽到独立 `extension/fenbi-parser.js`，供插件和 `backend/tests/test_fenbi_extract.mjs` 共享同一份源码。
2. **清理生产调试日志与冗余权限**：`extension/injected.js` 去掉全量 `console.log`（改为受控 debug 标志）；移除 `manifest.json` 未使用的 `scripting` 权限及 `content.js` 冗余动态 `<script>` 注入。
3. **加固 `stripHtml`**：域名校验改为 `new URL(src).hostname` 白名单检查，避免与前端安全策略不一致。

---

## 7. 前端 Phase F1 实施步骤与验收标准

### 7.1 实施顺序

1. **Step 1 · 基础工程与安全底座**：清理 `recharts`、安装 TanStack Query + Vitest + ESLint；落地 `lib/security/rich-text-parser.ts` + `components/shared/rich-text.tsx` 及 XSS 攻击向量单元测试；建立 `lib/api/` 分模块强类型客户端与 `lib/query/` 缓存层；统一全仓前端换行符为 LF。
2. **Step 2 · 全局壳与公共组件**：实现带高亮导航的 `AppShell`、主题切换、`ConfirmDialog`、`EmptyState`、`PageHeader`、全局 `error.tsx` / `loading.tsx` / `not-found.tsx`。
3. **Step 3 · 核心页面拆分与重构**：
   - 工作台（修复 `KeypointRadar` 加载态、接入按需 `WeaknessPanel`）；
   - 错题本（接入服务端模块筛选 + 诊断状态/关键词过滤 + 拆分子组件 + 替换安全 `RichText` 与 `ConfirmDialog`）；
   - 模块诊断（拆分组件 + 引入 `DiagnosisHistoryRepository` 适配层）；
   - 录入/诊断（保留纯文本模式并新增结构化录入 Tab 与自定义提示词）；
   - 设置页（拆分 3 个组件 + 接通多模型启用/禁用开关 + 独立行测试反馈）。
4. **Step 4 · 自动化验证与文档同步**：运行 `typecheck`、`lint`、`test`、`build`，同步修正文档中的端口说明差异。

### 7.2 验收标准

- [ ] **安全**：`RichText` 零 `dangerouslySetInnerHTML`，针对 `<script>`、`<im<b>g onerror=...>`、`javascript:`、`https://fb.evil.com/...` 等攻击载荷单测全部通过；
- [ ] **兼容性**：在不修改 `backend/` 任何一行代码的前提下，所有 5 个页面与现有 FastAPI 接口联调契约 100% 匹配；
- [ ] **功能闭环**：多模型启用/禁用开关可用、错题本支持按模块服务端筛选与状态/关键词过滤、雷达图加载不再闪烁空态、`/upload` 支持结构化录入、工作台可按需生成 AI 弱项总结；
- [ ] **工程质量**：`npm run typecheck`、`npm run lint`、`npm run test`、`npm run build` 全部通过且无告警错误。
