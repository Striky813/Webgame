"""游戏插件接口。

每款游戏在 `backend/games/<slug>/plugin.py` 中提供 `Plugin` 类，继承 GamePlugin。
平台只负责房间、连接与消息路由，游戏规则全部在插件内，且每个房间独立实例。

插件通过 GameContext 与平台交互，不能直接操作 WebSocket：
- ctx.broadcast(message)：向房间内所有连接广播
- ctx.send_to(user_id, message)：给单个玩家发消息
- ctx.finish(results)：结束本局并上报结果
- ctx.players()：当前玩家快照（只读）
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from typing import Any, TYPE_CHECKING

if TYPE_CHECKING:  # pragma: no cover - 仅类型提示，避免循环导入
    from app.rooms.manager import RoomManager
    from app.rooms.models import Room, RoomPlayer


@dataclass(frozen=True)
class PlayerView:
    """传给插件的玩家只读视图（不含 WebSocket 引用）。"""

    user_id: int
    nickname: str
    avatar: str
    is_host: bool
    connected: bool


class GameContext:
    """插件访问平台能力的唯一入口。"""

    def __init__(self, room: "Room", manager: "RoomManager") -> None:
        self._room = room
        self._manager = manager
        self._logger = logging.getLogger(f"game.{room.game_slug}")

    # ---------- 只读信息 ----------
    @property
    def room_id(self) -> str:
        return self._room.id

    @property
    def game_slug(self) -> str:
        return self._room.game_slug

    @property
    def room(self) -> "Room":
        return self._room

    def players(self) -> list[PlayerView]:
        return [
            PlayerView(
                user_id=p.user_id,
                nickname=p.nickname,
                avatar=p.avatar,
                is_host=p.is_host,
                connected=p.connected,
            )
            for p in self._room.players.values()
        ]

    def now(self) -> float:
        return time.monotonic()

    # ---------- 消息 ----------
    async def broadcast(self, message: dict, exclude: list[int] | None = None) -> None:
        await self._manager.broadcast(self._room, message, exclude=exclude or [])

    async def send_to(self, user_id: int, message: dict) -> None:
        player = self._room.players.get(user_id)
        if player is not None:
            await self._manager.send(player, message)

    # ---------- 生命周期 ----------
    async def finish(self, results: list[dict], reason: str = "finished") -> None:
        await self._manager.finish_game(self._room, results, reason)

    def log(self, message: str, *args: Any) -> None:
        self._logger.info("[房间 %s] " + message, self._room.id, *args)


class GamePlugin:
    """所有游戏的基类；默认实现均为空操作。"""

    # 服务器 tick 间隔（秒）
    tick_interval: float = 0.1

    def create_state(self, ctx: GameContext) -> Any:
        return {}

    async def on_start(self, ctx: GameContext, state: Any) -> None:
        pass

    async def on_player_join(self, ctx: GameContext, state: Any, player: PlayerView) -> None:
        pass

    async def on_player_leave(
        self, ctx: GameContext, state: Any, player: PlayerView, permanent: bool
    ) -> None:
        pass

    async def on_message(self, ctx: GameContext, state: Any, player: PlayerView, data: dict) -> None:
        pass

    async def on_tick(self, ctx: GameContext, state: Any) -> None:
        pass

    async def on_finish(self, ctx: GameContext, state: Any, results: list[dict]) -> None:
        pass

    async def on_destroy(self, ctx: GameContext, state: Any) -> None:
        pass

    def public_state(self, ctx: GameContext, state: Any) -> dict:
        """供重连/同步使用的公开状态。"""
        return {}
