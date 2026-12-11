"""登录会话的创建、校验与清理。

会话令牌只保存在客户端 HttpOnly Cookie 中，数据库存的是它的 SHA-256。
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.config import settings
from app.models.session import UserSession
from app.models.user import User


def _now() -> datetime:
    # 数据库中的时间是 naive UTC，统一转换，避免容器时区差异
    return datetime.now(timezone.utc).replace(tzinfo=None)


def create_session(db: Session, user: User) -> tuple[str, datetime]:
    from app.core.security import new_session_token

    raw, digest = new_session_token()
    expires_at = _now() + timedelta(days=settings.session_ttl_days)
    db.add(UserSession(id=digest, user_id=user.id, expires_at=expires_at))
    db.commit()
    return raw, expires_at


def load_user_by_token(db: Session, raw_token: str | None) -> User | None:
    """根据令牌取用户；过期或被删除则返回 None。"""
    from app.core.security import session_token_digest

    if not raw_token:
        return None
    digest = session_token_digest(raw_token)
    session = db.get(UserSession, digest)
    if session is None:
        return None

    now = _now()
    if session.expires_at <= now:
        db.delete(session)
        db.commit()
        return None

    user = db.get(User, session.user_id)
    if user is None:
        db.delete(session)
        db.commit()
        return None

    # 滑动续期：剩余不足一半时延长，避免长期登录突然失效
    if session.expires_at - now < timedelta(days=settings.session_ttl_days / 2):
        session.expires_at = now + timedelta(days=settings.session_ttl_days)
        db.commit()

    return user


def revoke_session(db: Session, raw_token: str | None) -> None:
    from app.core.security import session_token_digest

    if not raw_token:
        return
    db.execute(delete(UserSession).where(UserSession.id == session_token_digest(raw_token)))
    db.commit()


def revoke_all_sessions(db: Session, user_id: int, keep_token: str | None = None) -> None:
    """注销该用户的其它会话（改密码后使用）。"""
    from app.core.security import session_token_digest

    stmt = delete(UserSession).where(UserSession.user_id == user_id)
    if keep_token:
        stmt = stmt.where(UserSession.id != session_token_digest(keep_token))
    db.execute(stmt)
    db.commit()


def purge_expired(db: Session) -> None:
    db.execute(delete(UserSession).where(UserSession.expires_at <= _now()))
    db.commit()
