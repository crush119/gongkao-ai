"""统一 API 错误格式，保留旧客户端读取的 detail。"""
from http import HTTPStatus
from secrets import compare_digest
from typing import Optional

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.config import settings


class ErrorResponse(BaseModel):
    code: str
    detail: str
    fields: Optional[dict[str, str]] = None


async def require_token(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(HTTPBearer(auto_error=False)),
):
    if settings.API_TOKEN and (
        not credentials or not compare_digest(
            credentials.credentials.encode(), settings.API_TOKEN.encode()
        )
    ):
        raise HTTPException(
            status_code=401, detail="需要有效的访问令牌", headers={"WWW-Authenticate": "Bearer"}
        )


def install_handlers(app: FastAPI):
    @app.exception_handler(StarletteHTTPException)
    async def http_error(request: Request, exc: StarletteHTTPException):
        return JSONResponse(
            {"code": HTTPStatus(exc.status_code).name, "detail": str(exc.detail)},
            status_code=exc.status_code, headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        fields = {
            ".".join(map(str, error["loc"])): error["msg"]
            for error in exc.errors()
        }
        return JSONResponse(
            {"code": "VALIDATION_ERROR", "detail": "请求参数有误", "fields": fields},
            status_code=422,
        )

    @app.exception_handler(Exception)
    async def server_error(request: Request, exc: Exception):
        return JSONResponse(
            {"code": "INTERNAL_SERVER_ERROR", "detail": "服务内部错误，请查看后端日志"},
            status_code=500,
        )
