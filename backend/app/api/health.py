"""健康检查接口：用于 Docker healthcheck 与部署后自检。"""

from fastapi import APIRouter, HTTPException
from sqlalchemy import text

from app.config import settings
from app.db import engine

router = APIRouter(tags=["system"])


@router.get("/health")
def health() -> dict:
    """进程存活检查（不访问数据库，保证轻量）。"""
    return {
        "status": "ok",
        "app": settings.app_name,
        "version": settings.app_version,
        "env": settings.app_env,
    }


@router.get("/health/db")
def health_db() -> dict:
    """数据库连通性检查。"""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except Exception as exc:  # noqa: BLE001 - 把数据库错误转成 503
        raise HTTPException(status_code=503, detail="数据库不可用") from exc
    return {"status": "ok", "database": "connected"}
