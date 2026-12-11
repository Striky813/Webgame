"""房间管理器：进程内唯一，负责房间的创建、加入、离开、回收与广播。

约束（与项目文档一致）：
- 单进程、内存态；不做多 worker。
- 房间状态不写 MySQL。
- 空房间（无人）10 分钟后回收；断线玩家保留 60 秒等待重连。
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Iterable

from app.config import settings
from app.games import GameMeta, registry
from app.games.plugin import GameContext, PlayerView
from app.models.user import User
from app.rooms.models import CHAT_HISTORY_LIMIT, Room, RoomError, RoomPlayer, new_room_id

logger = logging.getLogger("app.rooms")


async def _close_quietly(ws, code: int = 4403) -> None:
    try:
        await ws.close(code=code)
    except Exception:  # noqa: BLE001 - 关闭失败无需处理
        pass


class RoomManager:
    def __init__(self) -> None:
        self._rooms: dict[str, Room] = {}
        self._sweeper: asyncio.Task | None = None

    # ---------- 查询 ----------
    def get(self, room_id: str | None) -> Room | None:
        if not room_id:
            return None
        return self._rooms.get(room_id.strip().upper())

    def list(self, game_slug: str | None = None) -> list[Room]:
        rooms = [
            r for r in self._rooms.values()
            if game_slug is None or r.game_slug == game_slug
        ]
        return sorted(rooms, key=lambda r: r.created_at, reverse=True)

    def user_room(self, user_id: int) -> Room | None:
        for room in self._rooms.values():
            if user_id in room.players:
                return room
        return None

    def player_count(self, game_slug: str) -> int:
        """在线人数（只统计已连接玩家），用于大厅展示。"""
        return sum(
            1
            for room in self._rooms.values() if room.game_slug == game_slug
            for player in room.players.values() if player.connected
        )

    def stats(self) -> dict:
        return {
            "rooms": len(self._rooms),
            "players": sum(len(r.players) for r in self._rooms.values()),
        }

    # ---------- 创建 ----------
    def create(self, meta: GameMeta, user: User, max_players: int | None = None) -> Room:
        existing = self.user_room(user.id)
        if existing is not None:
            raise RoomError(f"你已在房间 {existing.id} 中", "already_in_room")

        limit = meta.max_players
        if max_players is not None:
            if max_players < max(2, meta.min_players):
                raise RoomError(f"房间人数不能少于 {max(2, meta.min_players)} 人", "invalid_capacity")
            limit = min(max_players, meta.max_players, settings.room_max_players_cap)

        room_id = new_room_id()
        while room_id in self._rooms:
            room_id = new_room_id()

        room = Room(
            id=room_id,
            game_slug=meta.slug,
            game_name=meta.name,
            host_id=user.id,
            min_players=meta.min_players,
            max_players=limit,
        )
        host = RoomPlayer(
            user_id=user.id,
            username=user.username,
            nickname=user.nickname,
            avatar=user.avatar,
            is_host=True,
            connected=False,
        )
        room.players[user.id] = host
        self._rooms[room.id] = room
        logger.info("创建房间 %s（游戏=%s 房主=%s 上限=%d）", room.id, room.game_slug, user.username, limit)
        return room

    # ---------- 加入 ----------
    async def join(self, room: Room, user: User) -> RoomPlayer:
        async with room.lock:
            if room.status != "waiting":
                raise RoomError("游戏已经开始，无法加入", "room_started")
            if user.id in room.players:
                return room.players[user.id]
            if room.is_full():
                raise RoomError("房间已满", "room_full")
            other = self.user_room(user.id)
            if other is not None:
                raise RoomError(f"你已在房间 {other.id} 中", "already_in_room")

            player = RoomPlayer(
                user_id=user.id,
                username=user.username,
                nickname=user.nickname,
                avatar=user.avatar,
                connected=False,
            )
            room.players[user.id] = player
            room.last_active = time.monotonic()
            return player

    # ---------- 离开 ----------
    async def leave(self, room: Room, user_id: int, reason: str = "left") -> bool:
        async with room.lock:
            player = room.players.pop(user_id, None)
            if player is None:
                return False

            room.last_active = time.monotonic()
            logger.info("玩家 %s 离开房间 %s（原因=%s）", player.username, room.id, reason)

            await self.broadcast(room, {
                "type": "player_left",
                "user_id": player.user_id,
                "nickname": player.nickname,
                "reason": reason,
            })
            self._notify_plugin_leave(room, player)

            if not room.players:
                self._rooms.pop(room.id, None)
                logger.info("房间 %s 已空，回收", room.id)
                return True

            if player.is_host:
                successor = min(room.players.values(), key=lambda p: p.joined_at)
                successor.is_host = True
                room.host_id = successor.user_id
                await self.broadcast(room, {
                    "type": "host_changed",
                    "user_id": successor.user_id,
                    "nickname": successor.nickname,
                })
            return True

    # ---------- 关闭 ----------
    async def close(self, room: Room, reason: str = "closed") -> None:
        if room.plugin is not None and room.ctx is not None and room.state is not None:
            await self._call(room, room.plugin.on_destroy, room.ctx, room.state, label="on_destroy")
        if room.game_task is not None and not room.game_task.done():
            room.game_task.cancel()
        await self.broadcast(room, {"type": "room_closed", "reason": reason})
        # 不等待客户端完成关闭握手，避免某个卡住的连接拖住接口响应
        for player in list(room.players.values()):
            ws = player.ws
            player.ws = None
            player.connected = False
            if ws is not None:
                asyncio.create_task(_close_quietly(ws))
        self._rooms.pop(room.id, None)
        logger.info("房间 %s 已关闭（原因=%s）", room.id, reason)

    # ---------- 游戏生命周期（插件） ----------
    async def start_game(self, room: Room, user_id: int) -> None:
        if user_id != room.host_id:
            raise RoomError("只有房主可以开始游戏", "not_host")
        if room.status == "playing":
            raise RoomError("游戏已经开始", "already_started")

        min_players = max(2, room.min_players)
        if len(room.players) < min_players:
            raise RoomError(f"至少需要 {min_players} 名玩家", "not_enough_players")

        plugin = registry.plugin(room.game_slug)
        if plugin is None:
            raise RoomError("游戏逻辑尚未接入", "game_not_ready")

        ctx = GameContext(room, self)
        state = plugin.create_state(ctx)
        room.plugin = plugin
        room.ctx = ctx
        room.state = state if state is not None else {}
        room.results = None
        room.plugin_errors = 0
        room.status = "playing"
        room.started_at = time.monotonic()
        room.last_active = time.monotonic()

        await self.broadcast(room, {"type": "game_started", "game": room.game_slug})
        await self._call(room, plugin.on_start, ctx, room.state, label="on_start")

        room.game_task = asyncio.create_task(self._game_loop(room))
        logger.info("房间 %s 开始游戏（%s，%d 人）", room.id, room.game_slug, len(room.players))

    async def finish_game(self, room: Room, results: list[dict], reason: str = "finished") -> None:
        if room.status != "playing":
            return
        room.status = "finished"
        room.results = results
        room.last_active = time.monotonic()

        task = room.game_task
        room.game_task = None
        if task is not None and task is not asyncio.current_task() and not task.done():
            task.cancel()

        await self.broadcast(room, {"type": "game_over", "results": results, "reason": reason})
        if room.plugin is not None and room.ctx is not None:
            await self._call(room, room.plugin.on_finish, room.ctx, room.state, results, label="on_finish")

        # 结果入库放到线程里，失败也不影响对局结束
        if results:
            elapsed = time.monotonic() - room.started_at if room.started_at else 0
            duration = max(1, int(elapsed))
            from app.services.records import record_results

            asyncio.create_task(
                asyncio.to_thread(
                    record_results,
                    game_slug=room.game_slug,
                    room_id=room.id,
                    results=results,
                    duration_seconds=duration,
                )
            )
        logger.info("房间 %s 本局结束（%s）", room.id, reason)

    async def handle_game_message(self, room: Room, player: RoomPlayer, data: dict) -> None:
        if room.status != "playing" or room.plugin is None:
            return
        view = PlayerView(
            user_id=player.user_id,
            nickname=player.nickname,
            avatar=player.avatar,
            is_host=player.is_host,
            connected=player.connected,
        )
        await self._call(room, room.plugin.on_message, room.ctx, room.state, view, data, label="on_message")

    def public_game_state(self, room: Room) -> dict | None:
        if room.plugin is None or room.state is None:
            return None
        try:
            return room.plugin.public_state(room.ctx, room.state)
        except Exception:  # noqa: BLE001 - 序列化失败不能影响房间
            logger.exception("房间 %s 的游戏状态序列化失败", room.id)
            return None

    async def _game_loop(self, room: Room) -> None:
        plugin = room.plugin
        if plugin is None:
            return
        interval = max(0.03, float(getattr(plugin, "tick_interval", 0.1)))
        next_at = time.monotonic()
        try:
            while room.status == "playing" and self.get(room.id) is not None:
                # 用绝对时间推进，避免每轮 sleep 造成的累积漂移
                next_at += interval
                delay = next_at - time.monotonic()
                await asyncio.sleep(delay if delay > 0 else 0)
                if room.status != "playing":
                    break
                await self._call(room, plugin.on_tick, room.ctx, room.state, label="on_tick")
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            logger.exception("房间 %s 的游戏循环异常", room.id)
            await self.finish_game(room, [], "error")

    async def _call(self, room: Room, handler, *args, label: str = "handler") -> None:
        """调用插件方法，隔离异常：连续失败 5 次则结束本局，绝不影响服务器。"""
        try:
            await handler(*args)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - 插件异常必须被隔离
            room.plugin_errors += 1
            logger.exception("游戏插件异常（房间 %s，%s，第 %d 次）", room.id, label, room.plugin_errors)
            if room.plugin_errors >= 5 and room.status == "playing":
                await self.finish_game(room, [], "error")

    def _notify_plugin_leave(self, room: Room, player: RoomPlayer) -> None:
        """玩家永久离开时通知插件（断线重连不触发）。"""
        if room.plugin is None or room.status != "playing":
            return
        view = PlayerView(
            user_id=player.user_id,
            nickname=player.nickname,
            avatar=player.avatar,
            is_host=player.is_host,
            connected=False,
        )
        asyncio.create_task(self._call(room, room.plugin.on_player_leave, room.ctx, room.state, view, True, label="on_player_leave"))

    # ---------- 广播 ----------
    async def broadcast(
        self,
        room: Room,
        payload: dict,
        exclude: Iterable[int] = (),
    ) -> None:
        skip = set(exclude)
        now = time.monotonic()
        for player in list(room.players.values()):
            if player.user_id in skip or player.ws is None or not player.connected:
                continue
            try:
                await player.ws.send_json(payload)
            except Exception:  # noqa: BLE001 - 单个连接异常不能影响其它玩家
                logger.info("向 %s 发送消息失败，标记为断线", player.username)
                player.connected = False
                player.disconnected_at = now
                player.ws = None

    async def send(self, player: RoomPlayer, payload: dict) -> None:
        if player.ws is None:
            return
        try:
            await player.ws.send_json(payload)
        except Exception:  # noqa: BLE001
            player.connected = False
            player.disconnected_at = time.monotonic()
            player.ws = None

    def add_chat(self, room: Room, player: RoomPlayer, text: str) -> dict:
        message = {
            "type": "chat",
            "user_id": player.user_id,
            "nickname": player.nickname,
            "text": text,
            "at": time.strftime("%H:%M:%S"),
        }
        room.chat.append(message)
        if len(room.chat) > CHAT_HISTORY_LIMIT:
            del room.chat[:-CHAT_HISTORY_LIMIT]
        return message

    # ---------- 后台回收 ----------
    def start_sweeper(self) -> None:
        if self._sweeper is None or self._sweeper.done():
            self._sweeper = asyncio.create_task(self._sweep_loop())

    async def stop_sweeper(self) -> None:
        if self._sweeper is not None:
            self._sweeper.cancel()
            try:
                await self._sweeper
            except asyncio.CancelledError:
                pass
            self._sweeper = None

    async def _sweep_loop(self) -> None:
        while True:
            await asyncio.sleep(15)
            try:
                await self.sweep_once()
            except Exception:  # noqa: BLE001 - 回收任务不能死
                logger.exception("房间回收任务异常")

    async def sweep_once(self) -> None:
        now = time.monotonic()
        for room in list(self._rooms.values()):
            async with room.lock:
                # 1. 断线超时
                for player in list(room.players.values()):
                    if player.connected:
                        continue
                    if player.disconnected_at is None:
                        # 从未连上（例如创建后没进房间），按 last_active 计算
                        player.disconnected_at = room.last_active
                    if now - player.disconnected_at > settings.room_reconnect_grace_seconds:
                        room.players.pop(player.user_id, None)
                        logger.info("玩家 %s 断线超时，移出房间 %s", player.username, room.id)
                        await self.broadcast(room, {
                            "type": "player_left",
                            "user_id": player.user_id,
                            "nickname": player.nickname,
                            "reason": "timeout",
                        })
                        self._notify_plugin_leave(room, player)
                        if player.is_host and room.players:
                            successor = min(room.players.values(), key=lambda p: p.joined_at)
                            successor.is_host = True
                            room.host_id = successor.user_id
                            await self.broadcast(room, {
                                "type": "host_changed",
                                "user_id": successor.user_id,
                                "nickname": successor.nickname,
                            })

                # 2. 空房间回收
                if not room.players:
                    self._rooms.pop(room.id, None)
                    logger.info("房间 %s 空置，回收", room.id)
                elif now - room.last_active > settings.room_empty_ttl_seconds and not any(
                    p.connected for p in room.players.values()
                ):
                    self._rooms.pop(room.id, None)
                    logger.info("房间 %s 无人连接超过 %d 秒，回收", room.id, settings.room_empty_ttl_seconds)


manager = RoomManager()
