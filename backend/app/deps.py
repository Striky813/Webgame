"""请求依赖：从 Cookie 解析当前用户。"""

from __future__ import annotations

from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.config import settings
from app.core import sessions
from app.db import get_db
from app.models.user import User


def client_ip(request: Request) -> str:
    """Nginx 会写入 X-Real-IP；直接访问时回退到连接地址。"""
    forwarded = request.headers.get("x-real-ip")
    if forwarded:
        return forwarded.strip()
    if request.client:
        return request.client.host
    return "unknown"


def get_optional_user(
    request: Request,
    db: Session = Depends(get_db),
) -> User | None:
    token = request.cookies.get(settings.session_cookie_name)
    return sessions.load_user_by_token(db, token)


def require_user(user: User | None = Depends(get_optional_user)) -> User:
    if user is None:
        raise HTTPException(status_code=401, detail="请先登录")
    return user
