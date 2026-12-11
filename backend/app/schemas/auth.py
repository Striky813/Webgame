"""用户相关的请求/响应模型与预设头像。"""

from __future__ import annotations

from datetime import datetime, timezone

from pydantic import BaseModel, ConfigDict, field_serializer

# 预设头像：前端按 key 渲染渐变底色 + 昵称首字母
PRESET_AVATARS: list[str] = [
    "default",
    "aurora",
    "sunset",
    "forest",
    "ocean",
    "grape",
    "ember",
    "slate",
]


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    nickname: str
    avatar: str
    created_at: datetime
    last_login_at: datetime | None = None

    @field_serializer("created_at", "last_login_at")
    def _serialize_dt(self, value: datetime | None) -> str | None:
        # 数据库存的是 naive UTC，输出带 Z 的 ISO 时间，前端可正确转本地时间
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.isoformat()


class RegisterIn(BaseModel):
    username: str
    password: str
    nickname: str | None = None


class LoginIn(BaseModel):
    username: str
    password: str


class ProfileUpdateIn(BaseModel):
    nickname: str | None = None
    avatar: str | None = None


class PasswordChangeIn(BaseModel):
    current_password: str
    new_password: str
