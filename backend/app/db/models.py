from datetime import datetime, date
from enum import Enum
from typing import Optional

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
    question_id: int = Field(foreign_key="question.id", index=True)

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


class UserProgress(SQLModel, table=True):
    """进度追踪表，按天聚合。"""

    __tablename__ = "user_progress"

    id: Optional[int] = Field(default=None, primary_key=True)
    day: date = Field(index=True, description="统计日期")
    module: Optional[str] = Field(default=None, description="模块，None 表示全部")

    questions_done: int = Field(default=0, description="刷题数")
    wrong_count: int = Field(default=0, description="错题数")
    avg_time: float = Field(default=0.0, description="平均用时（秒）")

    updated_at: datetime = Field(default_factory=datetime.utcnow)


class AppConfig(SQLModel, table=True):
    """运行期配置表，单行（id=1）。

    允许在前端页面配置 NewAPI 地址 / key / 模型，改后即时生效，
    无需修改 .env 或重启后端。为空的字段回退到 .env 中的默认值。
    """

    __tablename__ = "app_config"

    id: Optional[int] = Field(default=1, primary_key=True)
    newapi_base_url: Optional[str] = Field(default=None, description="NewAPI base_url")
    newapi_api_key: Optional[str] = Field(default=None, description="NewAPI api_key")
    model_name: Optional[str] = Field(default=None, description="模型名")

    updated_at: datetime = Field(default_factory=datetime.utcnow)


class ModelConfig(SQLModel, table=True):
    """多模型配置表。每行代表一个可用的 LLM 模型配置，用于多模型联合诊断。"""

    __tablename__ = "model_config"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(description="配置名称，如'DeepSeek 诊断'")
    base_url: str = Field(description="API 地址")
    api_key: str = Field(description="API Key")
    model_name: str = Field(description="模型名，如 deepseek-chat")
    is_judge: bool = Field(default=False, description="是否用作裁判/综合模型")
    enabled: bool = Field(default=True, description="是否启用")
    sort_order: int = Field(default=0, description="排序权重")

    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)


class KeypointStat(SQLModel, table=True):
    """知识点正确率统计（弱项雷达数据源）。

    来自粉笔报告接口 subReports 的知识点树叶子节点，按知识点名累计。
    多次练习同一知识点会累加，用于计算真实正确率与平均用时。
    """

    __tablename__ = "keypoint_stat"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True, description="知识点名，如「词的辨析-搭配对象」")
    module: Optional[str] = Field(default=None, description="归属的六大模块")

    question_count: int = Field(default=0, description="累计做题数")
    correct_count: int = Field(default=0, description="累计做对数")
    time_sum: float = Field(default=0.0, description="累计用时（秒）")

    updated_at: datetime = Field(default_factory=datetime.utcnow)
