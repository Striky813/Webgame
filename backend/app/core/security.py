"""密码与会话令牌相关的安全工具。"""

from __future__ import annotations

import hashlib
import re
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

# Argon2id（argon2-cffi 默认即 Argon2id）
_hasher = PasswordHasher()

# 密码规则：6–72 位可打印 ASCII（英文、数字、符号）。
# 不要求大小写混合、数字或特殊字符组合；只要求不含中文/全角字符/空格。
_PASSWORD_RE = re.compile(r"^[\x21-\x7E]{6,72}$")
_USERNAME_RE = re.compile(r"^[A-Za-z0-9_]{3,20}$")

PASSWORD_HINT = "密码需为 6–72 位英文、数字或符号，不能包含中文、空格"


def validate_password(raw: str) -> str:
    """校验并返回密码；不符合规则时抛出 ValueError。"""
    if not isinstance(raw, str) or not _PASSWORD_RE.fullmatch(raw):
        raise ValueError(PASSWORD_HINT)
    return raw


def validate_username(raw: str) -> str:
    """用户名：3–20 位字母、数字、下划线。"""
    name = (raw or "").strip()
    if not _USERNAME_RE.fullmatch(name):
        raise ValueError("用户名需为 3–20 位字母、数字或下划线")
    return name


def hash_password(raw: str) -> str:
    return _hasher.hash(raw)


def verify_password(hash_value: str, raw: str) -> bool:
    try:
        _hasher.verify(hash_value, raw)
        return True
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(hash_value: str) -> bool:
    try:
        return _hasher.check_needs_rehash(hash_value)
    except InvalidHashError:
        return True


def new_session_token() -> tuple[str, str]:
    """生成会话令牌，返回 (明文令牌, 数据库中保存的哈希)。"""
    raw = secrets.token_urlsafe(32)
    return raw, session_token_digest(raw)


def session_token_digest(raw: str) -> str:
    # 数据库只保存令牌的 SHA-256，泄露数据库也无法直接登录
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()
