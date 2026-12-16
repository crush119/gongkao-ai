<div align="center">

<h1>考公 AI 智能提分系统</h1>
<h3>GongKao AI Agent</h3>

<p><b>私有部署的公考行测错题诊断与智能提分系统</b></p>

<p>连接粉笔 Web 端获取做题历史，用 LLM 做错题归因、知识点梳理与秒杀技巧生成，并持续追踪弱项。</p>

<p>
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="license">
  <img src="https://img.shields.io/badge/python-3.9-3776AB?logo=python&logoColor=white" alt="python">
  <img src="https://img.shields.io/badge/Next.js-App_Router-000000?logo=nextdotjs&logoColor=white" alt="nextjs">
  <img src="https://img.shields.io/badge/FastAPI-backend-009688?logo=fastapi&logoColor=white" alt="fastapi">
</p>

<p>
  <a href="#快速开始">快速开始</a> ·
  <a href="#技术要点">技术要点</a> ·
  <a href="project_spec.md">设计文档</a>
</p>

</div>

---

## 界面预览

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/dashboard.png" alt="工作台"><br><div align="center"><b>工作台</b>·刷题概览与弱项追踪</div></td>
    <td width="50%"><img src="docs/screenshots/mistakes.png" alt="错题本"><br><div align="center"><b>错题本</b>·按模块筛选与 AI 诊断</div></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/diagnosis.png" alt="AI 诊断"><br><div align="center"><b>AI 诊断</b>·错因归类与提分方案</div></td>
    <td width="50%"><img src="docs/screenshots/extension.png" alt="Chrome 插件"><br><div align="center"><b>Chrome 插件</b>·粉笔错题一键同步</div></td>
  </tr>
</table>

---

## 组成

- `backend/` — FastAPI + SQLite + httpx（对接 OpenAI 兼容接口）
- `frontend/` — Next.js (App Router) + Tailwind + shadcn 风格组件
- `extension/` — Chrome MV3 插件，抓取粉笔错题并一键同步

---

## 快速开始

### 1. 后端

```bash
cd backend
python -m venv .venv
# Windows (Git Bash)
source .venv/Scripts/activate
# macOS / Linux
# source .venv/bin/activate

python -X utf8 -m pip install --only-binary=greenlet -r requirements.txt

# 配置 LLM：复制 .env.example 为 .env 并填入 NewAPI 信息
cp .env.example .env
#   NEWAPI_BASE_URL=https://your-newapi-host/v1
#   NEWAPI_API_KEY=sk-xxx
#   MODEL_NAME=gpt-4o        # 或 deepseek-chat 等

uvicorn app.main:app --reload --port 8002
```

- API 文档 http://localhost:8002/docs
- 健康检查 http://localhost:8002/health
- 服务启动时自动运行 Alembic，默认数据库为 `backend/gongkao.db`。首次升级前请备份旧库，并以单个 Uvicorn worker 运行。详见[后端升级、配置与接口](backend/README.md)。

> 未配置 `NEWAPI_API_KEY` 时，录入/同步仍可保存错题，但 AI 诊断会返回空字段或错误提示。

### 2. 前端

```bash
cd frontend
npm ci
# 在 frontend/.env.local 中设置 NEXT_PUBLIC_API_BASE=http://localhost:8002
npm run dev
```

打开 http://localhost:3000 。前端与插件默认端口均为 8002；如后端运行在其它地址或端口，请在 `frontend/.env.local` 中设置 `NEXT_PUBLIC_API_BASE` 并在插件弹窗中同步修改。

页面：
- **工作台** `/` — 今日/累计刷题、错题率趋势、最弱知识点、各模块表现
- **错题本** `/mistakes` — 按模块筛选、查看/触发 AI 诊断
- **录入/诊断** `/upload` — 粘贴文本或结构化录入，实时诊断
- **模块诊断** `/diagnosis` — 综合诊断、批量诊断与历史报告
- **设置** `/settings` — 配置模型与连接参数

### 3. Chrome 插件

1. 打开 `chrome://extensions`，开启「开发者模式」。
2. 「加载已解压的扩展程序」，选择 `extension/` 目录。
3. 在粉笔网（fenbi.com）打开练习历史/解析页，插件会拦截接口并抓取错题。
4. 点击插件图标 → 确认后端地址 → 「同步至 AI 错题本」。

---

## 技术要点

- **LLM 客户端**（`llm_client.py`）统一走 OpenAI 兼容接口，`response_format=json_object` 不支持时自动降级，并对 ```json``` 代码块做容错解析。
- **RAG**（`rag_service.py`）通过字符 bigram 与 Dice 系数检索 `backend/knowledge/` 的模块资料和技能包，结合技能优先级与触发词排序。
- **解析服务**（`parser_service.py`）兼容手动文本、OCR 文本与粉笔接口 JSON 的字段别名，答案统一归一化为大写字母。
- **插件**采用「主世界拦截 fetch/XHR + 隔离世界 DOM 兜底」双策略，`document_start` 注入以确保早于页面请求。

## 本地验证

安装前后端依赖后，从项目根目录运行。后端测试使用内存 SQLite 和模拟模型，无需配置 API Key。

```bash
cd backend
python -m pip install pytest
python -X utf8 -m pytest -q
cd ..
node extension/test_merge.mjs
node backend/tests/test_fenbi_extract.mjs
npm --prefix frontend run build
```

## 环境说明

开发验证环境为 Python 3.9 和 Node 24。Windows 下使用 `-X utf8` 读取含中文注释的依赖文件，`--only-binary=greenlet` 让 pip 选择可用的预编译包。
