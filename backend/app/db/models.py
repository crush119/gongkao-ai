from datetime import datetime, date
from enum import Enum
from typing import Optional

from sqlalchemy import Index, text
from sqlmodel import Field, SQLModel, Relationship


class Module(str, Enum):
    """行测 / 申论 六大模块。"""

    YANYU = "言语理解"
    SHULIANG = "数量关系"
    PANDUAN = "判断推理"
    ZILIAO = "资料分析"
    CHANGSHI = "常识判断"
    SHENLUN = "申论"


class Question(SQLModel, table=True):
    """错题表。"""

    __tablename__ = "question"

    id: Optional[int] = Field(default=None, primary_key=True)
    content: str = Field(description="题目文本")
    options: Optional[str] = Field(default=None, description="选项，JSON 字符串")
    correct_answer: Optional[str] = Field(default=None, description="正确答案")
    user_answer: Optional[str] = Field(default=None, description="用户答案")
    explanation: Optional[str] = Field(default=None, description="原始解析")
    time_spent: Optional[int] = Field(default=None, description="用时（秒）")
    module: Optional[str] = Field(default=None, description="所属模块")
    knowledge_tag: Optional[str] = Field(default=None, description="知识点标签")
    error_type: Optional[str] = Field(default=None, description="错因分类")

    # 来源: manual / fenbi / ocr
    source: str = Field(default="manual")
    sync_key: Optional[str] = Field(default=None, unique=True, index=True)
    is_correct: bool = Field(default=False, description="用户是否答对")

    created_at: datetime = Field(default_factory=datetime.utcnow)

    diagnosis: Optional["Diagnosis"] = Relationship(
        back_populates="question",
        sa_relationship_kwargs={"uselist": False, "cascade": "all, delete-orphan"},
    )


class Diagnosis(SQLModel, table=True):
    """诊断表，一对一关联 Question。"""

    __tablename__ = "diagnosis"

    id: Optional[int] = Field(default=None, primary_key=True)
    question_id: int = Field(foreign_key="question.id", index=True, unique=True)

    module: Optional[str] = None
    knowledge_point: Optional[str] = None
    error_reason: Optional[str] = None
    correct_reasoning: Optional[str] = None
    core_concept: Optional[str] = None
    shortcut_skills: Optional[str] = None
    action_advice: Optional[str] = None

    raw_response: Optional[str] = Field(default=None, description="LLM 原始返回")
    model_used: Optional[str] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)

    question: Optional[Question] = Relationship(back_populates="diagnosis")


class PracticeReport(SQLModel, table=True):
    """一次练习。缺少练习时间时不将导入日冒充练习日。"""

    __tablename__ = "practice_report"

    id: str = Field(primary_key=True)
    practice_day: Optional[date] = Field(default=None, index=True)


class Attempt(SQLModel, table=True):
    """一份报告中每题一行，独立于可随时清理的错题详情。"""

    __tablename__ = "attempt"

    report_id: str = Field(foreign_key="practice_report.id", primary_key=True)
    question_id: str = Field(primary_key=True)
    module: Optional[str] = None
    is_correct: bool
    time_spent: Optional[int] = None


class ReportKeypoint(SQLModel, table=True):
    """按报告保存知识点快照，重发报告不重复累加。"""

    __tablename__ = "report_keypoint"

    report_id: str = Field(foreign_key="practice_report.id", primary_key=True)
    name: str = Field(primary_key=True)
    question_count: int
    correct_count: int
    time_sum: float


class ModelConfig(SQLModel, table=True):
    """主模型空字段回退到环境配置，其他行用于多模型联合诊断。"""

    __tablename__ = "model_config"
    __table_args__ = (
        Index(
            "uq_model_config_primary", "is_primary", unique=True,
            sqlite_where=text("is_primary = 1"), postgresql_where=text("is_primary"),
        ).ddl_if(dialect=("sqlite", "postgresql")),
    )

    id: Optional[int] = Field(default=None, primary_key=True)
    is_primary: bool = Field(default=False, sa_column_kwargs={"server_default": text("false")})
    name: str = Field(description="配置名称，如'DeepSeek 诊断'")
    base_url: str = Field(description="API 地址")
    api_key: str = Field(description="API Key")
    model_name: str = Field(description="模型名，如 deepseek-chat")
    is_judge: bool = Field(default=False, description="是否用作裁判/综合模型")
    enabled: bool = Field(default=True, description="是否启用")
    sort_order: int = Field(default=0, description="排序权重")

    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)


class ModuleReport(SQLModel, table=True):
    """模块报告快照，清理错题不会影响历史记录。"""

    __tablename__ = "module_report"

    id: Optional[int] = Field(default=None, primary_key=True)
    module: str = Field(index=True)
    kind: str
    question_count: int
    result_json: str
    created_at: datetime = Field(default_factory=datetime.utcnow, index=True)


class DiagnosisJob(SQLModel, table=True):
    """批量或多模型诊断的状态与结果。"""

    __tablename__ = "diagnosis_job"

    id: str = Field(primary_key=True)
    kind: str
    module: str
    status: str = Field(default="queued", index=True)
    total: int = 0
    done: int = 0
    failed: int = 0
    result_json: Optional[str] = None
    error: Optional[str] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)


class KeypointStat(SQLModel, table=True):
    """旧版本累计的雷达数据。只读保留，新的统计写入 ReportKeypoint。"""

    __tablename__ = "keypoint_stat"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True, description="知识点名，如「词的辨析-搭配对象」")
    module: Optional[str] = Field(default=None, description="归属的六大模块")

    question_count: int = Field(default=0, description="累计做题数")
    correct_count: int = Field(default=0, description="累计做对数")
    time_sum: float = Field(default=0.0, description="累计用时（秒）")

    updated_at: datetime = Field(default_factory=datetime.utcnow)
