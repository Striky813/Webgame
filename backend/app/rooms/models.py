"""房间与玩家数据结构（全部保存在进程内存中）。"""

from __future__ import annotations

import asyncio
import secrets
import time
from dataclasses import dataclass, field
from typing import Any

# 去掉容易看错的字符（0/O/1/I），方便口头报房间号
ROOM_ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
ROOM_ID_LENGTH = 6

# 聊天记录保留条数（仅用于房间内展示与重连补发）
CHAT_HISTORY_LIMIT = 30


def new_room_id() -> str:
    return "".join(secrets.choice(ROOM_ID_ALPHABET) for _ in range(ROOM_ID_LENGTH))


@dataclass
class RoomPlayer:
    user_id: int
    username: str
    nickname: str
    avatar: str
    is_host: bool = False
    connected: bool = True
    joined_at: float = field(default_factory=time.monotonic)
    disconnected_at: float | None = None
    # 直接持有 WebSocket 引用，只由网关层读写，插件无法访问
    ws: Any = None
    chat_times: list[float] = field(default_factory=list)

    def public(self) -> dict:
        return {
            "user_id": self.user_id,
            "username": self.username,
            "nickname": self.nickname,
            "avatar": self.avatar,
            "is_host": self.is_host,
            "connected": self.connected,
        }


@dataclass
class Room:
    id: str
    game_slug: str
    game_name: str
    host_id: int
    min_players: int
    max_players: int
    status: str = "waiting"  # waiting / playing / finished
    created_at: float = field(default_factory=time.monotonic)
    started_at: float | None = None
    last_active: float = field(default_factory=time.monotonic)
    players: dict[int, RoomPlayer] = field(default_factory=dict)
    chat: list[dict] = field(default_factory=list)
    # 游戏插件状态（阶段五起使用），每个房间独立实例
    state: Any = None
    plugin: Any = None
    ctx: Any = None
    game_task: Any = None
    results: list[dict] | None = None
    plugin_errors: int = 0
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    # ---------- 序列化 ----------
    def summary(self) -> dict:
        host = self.players.get(self.host_id)
        return {
            "id": self.id,
            "game_slug": self.game_slug,
            "game_name": self.game_name,
            "host_nickname": host.nickname if host else "—",
            "player_count": len(self.players),
            "connected_count": sum(1 for p in self.players.values() if p.connected),
            "max_players": self.max_players,
            "min_players": self.min_players,
            "status": self.status,
            "created_at": _iso(self.created_at),
        }

    def snapshot(self, viewer_id: int | None = None) -> dict:
        data = self.summary()
        data["players"] = self.players_public()
        data["you"] = viewer_id
        data["results"] = self.results
        return data

    def players_public(self) -> list[dict]:
        ordered = sorted(self.players.values(), key=lambda p: (not p.is_host, p.joined_at))
        return [p.public() for p in ordered]

    def is_full(self) -> bool:
        return len(self.players) >= self.max_players


def _iso(monotonic_value: float) -> str:
    """把 monotonic 时间换成便于前端展示的经过秒数（房间是临时对象，不需要真实时间）。"""
    return f"{max(0, int(time.monotonic() - monotonic_value))}s"


class RoomError(Exception):
    """房间操作的业务错误，由接口层转成 4xx。"""

    def __init__(self, message: str, code: str = "room_error") -> None:
        super().__init__(message)
        self.message = message
        self.code = code
