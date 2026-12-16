from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment / .env file."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # LLM / NewAPI
    NEWAPI_BASE_URL: str = "https://api.openai.com/v1"
    NEWAPI_API_KEY: str = Field("", repr=False)
    MODEL_NAME: str = "gpt-4o"
    LLM_TIMEOUT: float = Field(60.0, gt=0)
    LLM_MAX_CONCURRENCY: int = Field(4, ge=1)
    LLM_ALLOWED_HOSTS: str = ""
    MODULE_TOKEN_BUDGET: int = Field(12000, ge=3072)
    JOB_MAX_CONCURRENCY: int = Field(2, ge=1)

    # 可选。本地部署默认兼容未设置令牌的前端与插件。
    API_TOKEN: str = Field("", repr=False)
    API_KEY_ENCRYPTION_KEY: str = Field("", repr=False)

    # RAG
    RAG_TOP_K: int = Field(3, ge=0)

    # Database
    DATABASE_URL: str = "sqlite:///./gongkao.db"

    # CORS —— 支持逗号分隔的多个来源，兼容前端端口自动切换（3000/3001）
    FRONTEND_ORIGIN: str = (
        "http://localhost:3000,http://localhost:3001,"
        "http://127.0.0.1:3000,http://127.0.0.1:3001"
    )

    APP_NAME: str = "GongKao AI Agent"

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.FRONTEND_ORIGIN.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
