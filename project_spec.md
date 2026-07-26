# 考公 AI 智能提分系统 (GongKao AI Agent)

## 1. 项目定位

一个**私有部署**的公考（行测/申论）错题诊断与智能提分系统。它能连接粉笔 Web 端获取用户做题历史，利用 LLM 进行错题归因、知识点梳理和秒杀技巧生成，并持续追踪用户的弱项，动态调整学习计划。

## 2. 技术栈

| 层 | 选型 |
|---|---|
| 后端 | Python **FastAPI**（异步、自动 API 文档） |
| 前端 | **Next.js (App Router)** + Tailwind CSS + shadcn 风格组件 |
| 数据库 | **SQLite** + SQLModel ORM（MVP 零配置） |
| AI 接口 | 标准 **openai SDK**，通过环境变量连接 NewAPI |
| 浏览器插件 | **Chrome Extension (Manifest V3)** 抓取粉笔数据 |

## 3. 目录结构

```
gongkao-ai-agent/
├── backend/                    # FastAPI 后端
│   ├── app/
│   │   ├── api/               # 路由: questions / agent / analytics + schemas
│   │   ├── core/             # 配置 (config.py)
│   │   ├── db/               # models.py, session.py
│   │   ├── services/         # llm_client / agent_service / parser_service
│   │   │                     # rag_service / knowledge_base.md
│   │   └── main.py
│   ├── requirements.txt
│   ├── .env / .env.example
├── frontend/                   # Next.js 前端
│   ├── app/                  # 工作台(/) · 错题本(/mistakes) · 录入诊断(/upload)
│   ├── components/           # ui/* 原语 + trend-chart + diagnosis-card
│   ├── lib/                  # api.ts / types.ts / utils.ts
│   └── package.json
├── extension/                  # Chrome 插件（粉笔数据抓取）
│   ├── manifest.json
│   ├── content.js            # 隔离世界：接收数据、DOM 兜底、响应 popup
│   ├── injected.js           # 主世界：拦截 fetch/XHR 抓接口 JSON
│   ├── popup.html / popup.js # 同步面板
│   └── background.js         # service worker，角标计数
└── project_spec.md             # 本文档
```

## 4. 数据模型

- **Question（错题表）**：题目文本、选项、正确答案、用户答案、解析、用时、所属模块、知识点标签、错因分类、来源、是否答对。
- **Diagnosis（诊断表）**：一对一关联 Question，存储 AI 生成的核心知识点梳理、秒杀技巧、避坑指南、下一步建议、模型原始返回。
- **UserProgress（进度追踪表）**：按天聚合每日刷题数、错题数、各模块平均用时。

六大模块：`言语理解 / 数量关系 / 判断推理 / 资料分析 / 常识判断 / 申论`。

## 5. 核心 API

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/questions` | 结构化创建错题（可选自动诊断） |
| POST | `/api/questions/text` | 从纯文本/OCR 结果解析创建 |
| GET | `/api/questions` | 列表，支持 `module` / `only_wrong` 筛选 + 分页 |
| GET | `/api/questions/{id}` | 单题详情（含诊断） |
| DELETE | `/api/questions/{id}` | 删除 |
| POST | `/api/questions/sync` | 接收插件批量数据，去重 + 可选诊断 |
| POST | `/api/agent/diagnose` | 即时诊断（已存题落库 / 临时题不落库） |
| GET | `/api/analytics/dashboard` | 工作台聚合：今日/累计、趋势、模块表现、最弱知识点 |
| GET | `/api/analytics/weakness` | AI 弱项总结与一周提分计划 |

交互式文档：后端启动后访问 `http://localhost:8000/docs`。

## 6. Agent 提示词（System Prompt）

后端 `agent_service.py` 调用 LLM 时，约束模型输出结构化 JSON：

```json
{
  "module": "言语理解/数量关系/判断推理/资料分析/常识判断/申论",
  "knowledge_point": "具体的二级/三级知识点",
  "error_reason": "深层原因（知识盲区/技巧缺失/审题陷阱/计算粗心/超时）",
  "core_concept": "该知识点的核心原理、公式或逻辑规则梳理",
  "shortcut_skills": "秒杀技巧、避坑指南或快速解题路径",
  "action_advice": "具体的下一步针对性训练建议"
}
```

## 7. RAG 增强

`rag_service.py` 采用**零依赖**的字符 bigram + Dice 系数检索，把本地 `knowledge_base.md`（速算技巧/公式/高频词）切片后按相关度召回 top-k，作为上下文注入 Prompt，抑制模型臆造公式。后续可平滑替换为 ChromaDB / FAISS。

## 8. 开发路线与状态

- **Phase 1 · 后端 API** ✅ 数据库、LLMClient、Agent 服务、RAG、全部路由
- **Phase 2 · 前端 Dashboard 与手动诊断** ✅ 工作台 / 错题本 / 录入诊断三页
- **Phase 3 · Chrome 插件** ✅ 接口拦截 + DOM 兜底 + 一键同步
- **Phase 4 · RAG 与循环追踪** ✅ 关键词 RAG、弱项聚合与提分建议

## 9. 快速开始

见根目录 `README.md`。
