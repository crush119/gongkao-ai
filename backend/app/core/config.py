from functools import lru_cache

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
    NEWAPI_API_KEY: str = ""
    MODEL_NAME: str = "gpt-4o"
    LLM_TIMEOUT: float = 60.0

    # RAG
    RAG_TOP_K: int = 3

    # Database
    DATABASE_URL: str = "sqlite:///./gongkao.db"

    # CORS —— 支持逗号分隔的多个来源，兼容前端端口自动切换（3000/3001）
    FRONTEND_ORIGIN: str = "http://localhost:3000,http://localhost:3001"

    APP_NAME: str = "GongKao AI Agent"

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.FRONTEND_ORIGIN.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
