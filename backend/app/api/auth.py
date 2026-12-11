"""注册、登录、退出、当前用户。

会话使用 HttpOnly Cookie；数据库只保存令牌哈希。
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import settings
from app.core import sessions
from app.core.ratelimit import login_limiter, register_limiter
from app.core.security import hash_password, validate_password, validate_username, verify_password
from app.db import get_db
from app.deps import client_ip, get_optional_user
from app.models.user import User
from app.schemas.auth import PRESET_AVATARS, LoginIn, RegisterIn, UserOut

logger = logging.getLogger("app.auth")
router = APIRouter(prefix="/auth", tags=["auth"])


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        max_age=settings.session_ttl_days * 24 * 3600,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )


def _clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        key=settings.session_cookie_name,
        path="/",
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
    )


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(
    payload: RegisterIn,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict:
    ip = client_ip(request)
    if not register_limiter.allow(ip):
        raise HTTPException(
            status_code=429,
            detail=f"注册过于频繁，请 {register_limiter.retry_after(ip) // 60 + 1} 分钟后再试",
        )

    try:
        username = validate_username(payload.username)
        password = validate_password(payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    nickname = (payload.nickname or "").strip() or username
    if len(nickname) > 20:
        raise HTTPException(status_code=400, detail="昵称最多 20 个字符")

    user = User(
        username=username.lower(),
        password_hash=hash_password(password),
        nickname=nickname,
        avatar="default",
        last_login_at=_now(),
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="该用户名已被使用") from None

    db.refresh(user)
    sessions.purge_expired(db)
    token, _ = sessions.create_session(db, user)
    _set_session_cookie(response, token)
    logger.info("新用户注册: %s (ip=%s)", user.username, ip)
    return {"user": UserOut.model_validate(user), "avatars": PRESET_AVATARS}


@router.post("/login")
def login(
    payload: LoginIn,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict:
    ip = client_ip(request)
    if not login_limiter.allow(ip):
        raise HTTPException(
            status_code=429,
            detail=f"尝试次数过多，请 {login_limiter.retry_after(ip) // 60 + 1} 分钟后再试",
        )

    username = (payload.username or "").strip().lower()
    user = db.query(User).filter(User.username == username).one_or_none()
    if user is None or not verify_password(user.password_hash, payload.password or ""):
        # 统一提示，避免暴露用户名是否存在
        raise HTTPException(status_code=401, detail="用户名或密码错误")

    login_limiter.reset(ip)
    user.last_login_at = _now()
    db.commit()
    db.refresh(user)

    sessions.purge_expired(db)
    token, _ = sessions.create_session(db, user)
    _set_session_cookie(response, token)
    logger.info("用户登录: %s (ip=%s)", user.username, ip)
    return {"user": UserOut.model_validate(user), "avatars": PRESET_AVATARS}


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict:
    token = request.cookies.get(settings.session_cookie_name)
    if token:
        sessions.revoke_session(db, token)
    _clear_session_cookie(response)
    return {"ok": True}


@router.get("/me")
def me(
    user: User | None = Depends(get_optional_user),
) -> dict:
    """未登录时返回 user=null，前端据此进入游客模式。"""
    return {
        "user": UserOut.model_validate(user) if user else None,
        "avatars": PRESET_AVATARS,
    }
