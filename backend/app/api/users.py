"""当前用户的资料管理：昵称、头像、修改密码。"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.config import settings
from app.core import sessions
from app.core.security import hash_password, validate_password, verify_password
from app.db import get_db
from app.deps import require_user
from app.models.user import User
from app.schemas.auth import PRESET_AVATARS, PasswordChangeIn, ProfileUpdateIn, UserOut
from app.services import records

logger = logging.getLogger("app.users")
router = APIRouter(prefix="/users", tags=["users"])


@router.patch("/me")
def update_profile(
    payload: ProfileUpdateIn,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> dict:
    if payload.nickname is not None:
        nickname = payload.nickname.strip()
        if not nickname:
            raise HTTPException(status_code=400, detail="昵称不能为空")
        if len(nickname) > 20:
            raise HTTPException(status_code=400, detail="昵称最多 20 个字符")
        user.nickname = nickname

    if payload.avatar is not None:
        if payload.avatar not in PRESET_AVATARS:
            raise HTTPException(status_code=400, detail="头像不存在")
        user.avatar = payload.avatar

    db.commit()
    db.refresh(user)
    return {"user": UserOut.model_validate(user)}


@router.get("/me/stats")
def my_stats(user: User = Depends(require_user)) -> dict:
    """个人战绩汇总（对局数、胜场、总分、游戏时长）。"""
    return records.get_stats(user.id)


@router.get("/me/history")
def my_history(
    limit: int = 20,
    user: User = Depends(require_user),
) -> list[dict]:
    """最近的对局记录，最多 50 条。"""
    return records.get_history(user.id, limit=max(1, min(50, limit)))


@router.post("/me/password")
def change_password(
    payload: PasswordChangeIn,
    request: Request,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> dict:
    if not verify_password(user.password_hash, payload.current_password or ""):
        raise HTTPException(status_code=400, detail="当前密码不正确")

    try:
        new_password = validate_password(payload.new_password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if verify_password(user.password_hash, new_password):
        raise HTTPException(status_code=400, detail="新密码不能与当前密码相同")

    user.password_hash = hash_password(new_password)
    db.commit()

    # 其它设备上的登录全部失效，当前会话保留
    token = request.cookies.get(settings.session_cookie_name)
    sessions.revoke_all_sessions(db, user.id, keep_token=token)
    logger.info("用户修改密码: %s", user.username)
    return {"ok": True}
