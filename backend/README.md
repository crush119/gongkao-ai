# 后端运行与升级

在 `backend/` 下激活 Python 3.9+ 虚拟环境，执行以下命令。可选配置见 [.env.example](.env.example)。

```bash
python -X utf8 -m pip install -r requirements.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8002
```

服务提供 [OpenAPI 文档](http://127.0.0.1:8002/docs) 和 [健康检查](http://127.0.0.1:8002/health)。默认数据库是当前目录的 `gongkao.db`。

## 从旧库升级

1. 停止旧版服务，备份数据库及对应的配置文件。使用 SQLite 备份工具可保留已提交到 WAL 的内容。以下命令在当前目录创建一份带时间戳的副本，源数据库必须存在。
   ```bash
   python -c "import sqlite3,time; src=sqlite3.connect('file:gongkao.db?mode=ro',uri=True); dst=sqlite3.connect('gongkao-backup-%d.db'%time.time_ns()); src.backup(dst); dst.close(); src.close()"
   ```
2. 启动服务时自动执行 Alembic。可在启动前手动运行 `python -m alembic upgrade head`，用 `python -m alembic current` 查看版本。不要对未升级的旧库直接执行 `stamp head`。
3. 核对主模型和多模型配置、错题数量与统计。主模型从 `app_config` 迁入 `model_config`，原多模型 ID 保持不变。每道题仅保留创建时间最新的诊断，时间相同时保留 ID 最大的一条。去重无法通过降级撤销，回退需同时恢复旧版应用与升级前备份。

SQLite 文件库启用 WAL、外键与 5 秒忙等待。默认部署使用**一个进程、一个 worker**。任务状态写入数据库，调度和取消由进程内的异步队列负责。重启时未完成的任务标记为 `failed`，不会自动重新调用模型。

## 模型和访问控制

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `NEWAPI_BASE_URL`、`NEWAPI_API_KEY`、`MODEL_NAME` | 见示例文件 | 主模型未设置的字段回退至环境配置。环境密钥仅用于同源站点 |
| `LLM_ALLOWED_HOSTS` | 空 | 显式允许内网模型主机，以逗号分隔。与 `NEWAPI_BASE_URL` 同源的地址已允许 |
| `LLM_TIMEOUT` | 60 | 单次模型调用的超时秒数。429 和 5xx 最多退避重试两次 |
| `LLM_MAX_CONCURRENCY` | 4 | 全部请求同时访问模型服务的上限 |
| `JOB_MAX_CONCURRENCY` | 2 | 同时运行的后台诊断任务上限 |
| `RAG_TOP_K` | 3 | 单题检索片段数，资料见 [knowledge](knowledge/) |
| `MODULE_TOKEN_BUDGET` | 12000 | 模块分析与裁判的输入预算，最小 3072。按 UTF-8 字节数保守估算文本 token，模型输出另计 |
| `API_TOKEN` | 空 | 设置后，所有 `/api` 客户端需要发送 `Authorization: Bearer <token>`。健康检查仍然公开 |
| `API_KEY_ENCRYPTION_KEY` | 空 | 用于加密数据库中模型密钥的 Fernet 密钥 |

- 默认未开启鉴权，建议仅监听本机。前端和插件需支持令牌后才能开启鉴权。通过浏览器读取受保护的 SSE 时，请使用可设置请求头的流式客户端。
- 模型地址须使用 HTTP(S)，推荐 HTTPS。默认允许公网目标。请求前会检查解析地址并禁用自动重定向，敏感环境仍需限制服务出站网络。切换模型站点时请同时提交新密钥或清空旧密钥。
- 启用加密前请备份。使用 `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` 生成独立密钥，妥善保留在数据库之外。应用启动时会加密已有明文。丢失或直接替换该密钥会导致旧密文不可读。启用前的备份和 SQLite 历史页仍可能含有明文。

## 接口增量

原同步接口继续返回完整结果。错误响应保留字符串 `detail`，新增 `code`，参数错误还会给出 `fields`。

| 路径 | 行为 |
| --- | --- |
| `GET /api/questions` | 继续返回数组，增加 `q`、`diagnosed` 和 `knowledge_tag` 筛选，先筛选再分页 |
| `GET /api/questions/summary` | 按模块和题型统计错题的 `total`、`undiagnosed`，可按模块及上述条件筛选 |
| `GET /api/agent/module-reports` | 支持 `module`、`offset` 和 `limit`，返回 `{total, items}`，按时间倒序 |
| `GET /api/agent/module-reports/{id}` | 在元数据上增加 `result`，包含当次完整报告 |
| `DELETE /api/agent/module-reports/{id}` | 从历史列表删除指定报告，返回 `{deleted: id}` |
| `POST /api/jobs/batch-diagnose`、`POST /api/jobs/multi-model-diagnose` | 提交 `{"module":"数量关系","custom_prompt":"简答"}`，提示词可省略。返回 HTTP 202 和 `{job_id, status: "queued"}` |
| `GET /api/jobs/{job_id}` | 查询 `status`、`progress`、`result` 和 `error` |
| `GET /api/jobs/{job_id}/events` | SSE 发送当前状态及后续变化，终态后关闭 |
| `POST /api/jobs/{job_id}/cancel` | 取消排队或运行中的任务，已完成的单题诊断保留 |

- 任务从 `queued` 进入 `running`，终态为 `succeeded`、`failed` 或 `cancelled`。进度中的 `done` 包含 `failed`。批量任务按题计数，多模型任务按独立模型计数，裁判汇总完成后才返回最终结果。批量任务允许部分失败，重试时跳过已有有效诊断的题目。
- 成功生成的单模型和多模型模块报告自动入库。报告历史与原题、任务结果独立保存。旧浏览器中的本地历史不会自动导入。

## 离线验证

```bash
python -m pip install pytest
python -X utf8 -m pytest -q
node tests/test_fenbi_extract.mjs
```
