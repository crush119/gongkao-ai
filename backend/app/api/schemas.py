"""API 层的 Pydantic 请求/响应模型。

与数据库 SQLModel 分离，保持 API 契约稳定、可控。
"""
from __future__ import annotations

from datetime import datetime, date
from typing import Any, Literal, Optional

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator


# ---------- Question ----------
class QuestionCreate(BaseModel):
    """手动创建错题（结构化）。"""

    content: str
    options: Optional[Any] = None
    correct_answer: Optional[str] = None
    user_answer: Optional[str] = None
    explanation: Optional[str] = None
    time_spent: Optional[int] = None
    module: Optional[str] = None
    knowledge_tag: Optional[str] = None
    source: str = "manual"


class QuestionTextCreate(BaseModel):
    """从纯文本创建错题，交给 parser 解析。"""

    text: str
    auto_diagnose: bool = True


class DiagnosisRead(BaseModel):
    id: int
    module: Optional[str] = None
    knowledge_point: Optional[str] = None
    error_reason: Optional[str] = None
    correct_reasoning: Optional[str] = None
    core_concept: Optional[str] = None
    shortcut_skills: Optional[str] = None
    action_advice: Optional[str] = None
    model_used: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class QuestionRead(BaseModel):
    id: int
    content: str
    options: Optional[str] = None
    correct_answer: Optional[str] = None
    user_answer: Optional[str] = None
    explanation: Optional[str] = None
    time_spent: Optional[int] = None
    module: Optional[str] = None
    knowledge_tag: Optional[str] = None
    error_type: Optional[str] = None
    source: str
    is_correct: bool
    created_at: datetime
    diagnosis: Optional[DiagnosisRead] = None

    model_config = ConfigDict(from_attributes=True)


# ---------- Sync (fenbi extension) ----------
class AttemptInput(BaseModel):
    """练习的判题结果，不包含题干或解析。"""

    model_config = ConfigDict(str_strip_whitespace=True)

    question_id: str = Field(min_length=1)
    module: Optional[str] = None
    is_correct: bool
    time_spent: Optional[int] = Field(None, ge=0)


class KeypointInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1)
    question_count: int = Field(ge=0)
    correct_count: int = Field(0, ge=0)
    time: float = Field(0, ge=0, allow_inf_nan=False)

    @model_validator(mode="after")
    def check_counts(self):
        if self.correct_count > self.question_count:
            raise ValueError("答对题数不能超过练习题数")
        return self


class SyncPayload(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    report_id: Optional[str] = Field(None, min_length=1)
    practiced_at: Optional[AwareDatetime] = None
    attempts: list[AttemptInput] = Field(default_factory=list)
    items: list[dict[str, Any]] = Field(default_factory=list)
    auto_diagnose: bool = False
    keypoint_stats: list[KeypointInput] = Field(default_factory=list)

    @model_validator(mode="after")
    def check_attempts(self):
        if self.attempts and not self.report_id:
            raise ValueError("同步作答记录需要报告 ID")
        if len({a.question_id for a in self.attempts}) != len(self.attempts):
            raise ValueError("同一份练习报告中的题目 ID 不能重复")
        return self


class SyncResult(BaseModel):
    report_id: Optional[str] = None
    accepted_attempts: int
    received: int
    saved: int
    skipped: int
    diagnosed: int
    diagnosis_failed: int = 0
    question_ids: list[int]


# ---------- Agent ----------
class DiagnoseRequest(BaseModel):
    """对已存在的题目或临时题目做诊断。"""

    question_id: Optional[int] = None
    content: Optional[str] = None
    options: Optional[Any] = None
    correct_answer: Optional[str] = None
    user_answer: Optional[str] = None
    explanation: Optional[str] = None
    time_spent: Optional[int] = None
    module: Optional[str] = None
    use_rag: bool = True
    custom_prompt: Optional[str] = None  # 用户自定义诊断提示词（博主解题框架等）


class DiagnoseResponse(BaseModel):
    module: str
    knowledge_point: str
    error_reason: str
    correct_reasoning: str = ""  # 正确解题思路
    core_concept: str
    shortcut_skills: str
    action_advice: str
    rag_hits: int = 0
    model_used: Optional[str] = None
    question_id: Optional[int] = None


# ---------- Analytics ----------
class ModuleStat(BaseModel):
    module: str
    total: int
    wrong: int
    wrong_rate: float
    avg_time: Optional[float]


class TrendPoint(BaseModel):
    day: date
    questions_done: int
    wrong_count: int
    wrong_rate: Optional[float]


class DashboardResponse(BaseModel):
    today_done: int
    today_wrong: int
    today_wrong_rate: Optional[float]
    total_questions: int
    total_wrong: int
    notebook_wrong: int
    undated_attempts: int
    weakest_points: list[str]
    module_stats: list[ModuleStat]
    trend: list[TrendPoint]


class WeaknessSummary(BaseModel):
    weakest_modules: list[str]
    summary: str
    weekly_plan: list[str]


# ---------- Settings ----------
class SettingsRead(BaseModel):
    """回传给前端的配置。绝不回传 api_key 明文，只回传是否已配置与掩码。"""

    base_url: str
    model_name: str
    key_configured: bool
    key_masked: str  # 形如 sk-****abcd，未配置时为空串
    source: str  # db / env


class SettingsUpdate(BaseModel):
    """前端提交的配置更新。

    - api_key 传 None（字段缺省）表示不改动已存的 key；
    - 传空串表示清空、回退 .env。
    """

    base_url: Optional[str] = None
    model_name: Optional[str] = None
    api_key: Optional[str] = None


class SettingsTestResult(BaseModel):
    ok: bool
    message: str
    model_used: Optional[str] = None


class ModelsResult(BaseModel):
    ok: bool
    models: list[str] = Field(default_factory=list)
    message: str = ""


# ---------- Module Diagnose (模块综合诊断) ----------
class ModuleDiagnoseRequest(BaseModel):
    """对一个模块做综合诊断（错题摘要 + 知识库）。"""

    module: str
    custom_prompt: Optional[str] = None


class ModuleDiagnoseResponse(BaseModel):
    module: str
    total_wrong: int
    knowledge_gaps: list[str] = Field(default_factory=list)
    error_patterns: list[str] = Field(default_factory=list)
    improvement_plan: list[str] = Field(default_factory=list)
    weekly_schedule: list[str] = Field(default_factory=list)
    summary: str = ""
    model_used: Optional[str] = None


class BatchDiagnoseRequest(BaseModel):
    """对一个模块的全部未诊断错题逐一做 AI 诊断。"""

    module: str
    custom_prompt: Optional[str] = None


class BatchDiagnoseResponse(BaseModel):
    total: int
    diagnosed: int
    failed: int


# ---------- Multi-Model Config ----------
class ModelConfigCreate(BaseModel):
    name: str
    base_url: str
    api_key: str
    model_name: str
    is_judge: bool = False


class ModelConfigUpdate(BaseModel):
    name: Optional[str] = None
    base_url: Optional[str] = None
    api_key: Optional[str] = None
    model_name: Optional[str] = None
    is_judge: Optional[bool] = None
    enabled: Optional[bool] = None
    sort_order: Optional[int] = None


class ModelConfigRead(BaseModel):
    id: int
    name: str
    base_url: str
    model_name: str
    is_judge: bool
    enabled: bool
    sort_order: int
    key_configured: bool
    key_masked: str


# ---------- Multi-Model Diagnose ----------
class MultiModelDiagnoseRequest(BaseModel):
    module: str
    custom_prompt: Optional[str] = None


class IndividualModelResult(BaseModel):
    model_name: str
    config_name: str = ""
    knowledge_gaps: list[str] = Field(default_factory=list)
    error_patterns: list[str] = Field(default_factory=list)
    improvement_plan: list[str] = Field(default_factory=list)
    weekly_schedule: list[str] = Field(default_factory=list)
    summary: str = ""
    error: Optional[str] = None


class MultiModelDiagnoseResponse(BaseModel):
    module: str
    total_wrong: int
    knowledge_gaps: list[str] = Field(default_factory=list)
    error_patterns: list[str] = Field(default_factory=list)
    improvement_plan: list[str] = Field(default_factory=list)
    weekly_schedule: list[str] = Field(default_factory=list)
    summary: str = ""
    model_used: Optional[str] = None
    is_multi_model: bool = True
    models_used: list[str] = Field(default_factory=list)
    judge_model: Optional[str] = None
    individual_results: list[IndividualModelResult] = Field(default_factory=list)


class ModuleReportItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    module: str
    kind: Literal["module", "multi"]
    question_count: int
    created_at: datetime


class ModuleReportPage(BaseModel):
    total: int
    items: list[ModuleReportItem]


class ModuleReportDetail(ModuleReportItem):
    result: dict[str, Any]


class JobAccepted(BaseModel):
    job_id: str
    status: Literal["queued"] = "queued"


class JobProgress(BaseModel):
    total: int
    done: int
    failed: int


class JobStatus(BaseModel):
    job_id: str
    status: Literal["queued", "running", "succeeded", "failed", "cancelled"]
    progress: JobProgress
    result: Optional[dict[str, Any]] = None
    error: Optional[str] = None


# ---------- Radar (知识点弱项雷达) ----------
class KeypointStatRead(BaseModel):
    name: str
    question_count: int
    correct_count: int
    wrong_count: int
    accuracy: float          # 正确率 0~1
    avg_time: float          # 平均用时（秒）
    module: Optional[str] = None


class RadarResponse(BaseModel):
    # 按正确率升序（最弱在前）的知识点统计
    keypoints: list[KeypointStatRead] = Field(default_factory=list)
    # 最弱的若干知识点名，便于前端高亮
    weakest: list[str] = Field(default_factory=list)
