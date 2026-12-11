"""FastAPI 应用入口。

第一阶段只提供：健康检查、平台元信息、静态页面（由 Nginx 提供）。
后续阶段在此处挂载用户、游戏、房间、WebSocket 路由。
"""

import asyncio
import logging
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api import auth, games, health, meta, rooms, users
from app.config import settings
from app.core import sessions
from app.db import SessionLocal, engine
from app.games import registry
from app.rooms import manager
from app.rooms.gateway import router as room_ws_router

logging.basicConfig(
    level=settings.log_level.upper(),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("app")


async def _session_sweeper() -> None:
    """每小时清理一次过期会话，避免 user_sessions 无限增长。"""

    def purge() -> None:
        with SessionLocal() as db:
            sessions.purge_expired(db)

    while True:
        await asyncio.sleep(3600)
        try:
            await asyncio.to_thread(purge)
        except Exception:  # noqa: BLE001 - 清理任务不能死
            logger.exception("清理过期会话失败")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 启动时确认数据库可用（迁移已在 entrypoint 中执行）
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))

    # 扫描 backend/games/*/game.json 注册游戏，并同步到数据库
    registry.load()
    registry.sync_to_database()

    # 房间回收任务（空房间 10 分钟、断线玩家 60 秒）
    manager.start_sweeper()
    session_task = asyncio.create_task(_session_sweeper())

    logger.info(
        "API 启动完成，环境=%s 版本=%s 已注册游戏=%d",
        settings.app_env,
        settings.app_version,
        len(registry),
    )
    yield
    session_task.cancel()
    try:
        await session_task
    except asyncio.CancelledError:
        pass
    await manager.stop_sweeper()
    engine.dispose()
    logger.info("API 已关闭")


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    docs_url="/api/docs",
    redoc_url=None,
    openapi_url="/api/openapi.json",
    lifespan=lifespan,
)

app.include_router(health.router, prefix="/api")
app.include_router(meta.router, prefix="/api")
app.include_router(games.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(users.router, prefix="/api")
app.include_router(rooms.router, prefix="/api")
app.include_router(room_ws_router)


@app.middleware("http")
async def same_origin_guard(request: Request, call_next):
    """基础 CSRF 防护：写操作要求 Origin 与 Host 一致。

    Cookie 本身是 SameSite=Lax，跨站表单/脚本无法携带；这里再校验一次 Origin。
    """
    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        origin = request.headers.get("origin")
        if origin:
            host = request.headers.get("x-forwarded-host") or request.headers.get("host", "")
            if urlsplit(origin).netloc != host:
                return JSONResponse({"detail": "跨站请求已被拒绝"}, status_code=403)
    return await call_next(request)


@app.get("/api/ping", include_in_schema=False)
def ping() -> dict:
    """最轻量的存活探针（容器内 healthcheck 使用）。"""
    return {"pong": True}
