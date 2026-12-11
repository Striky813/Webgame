"""房间 WebSocket 网关。

协议（JSON 文本帧）：

客户端 -> 服务端
    {"type": "ping"}
    {"type": "chat", "text": "..."}
    {"type": "start"}            # 仅房主
    {"type": "leave"}

服务端 -> 客户端
    {"type": "welcome", "room": {...}, "chat": [...], "joined": bool}
    {"type": "player_joined" | "player_reconnected" | "player_disconnected", "player": {...}}
    {"type": "player_left", "user_id": 1, "nickname": "...", "reason": "left|timeout"}
    {"type": "host_changed", "user_id": 1, "nickname": "..."}
    {"type": "chat", "user_id": 1, "nickname": "...", "text": "...", "at": "12:34:56"}
    {"type": "pong", "ts": 123}
    {"type": "error", "message": "...", "code": "..."}
    {"type": "room_closed", "reason": "..."}

所有房间相关操作都使用「连接绑定的房间」，客户端消息里的任何 room_id 都会被忽略，
因此无法伪造房间号向别的房间广播。
"""

from __future__ import annotations

import json
import logging
import time

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from starlette.concurrency import run_in_threadpool

from app.config import settings
from app.core import sessions
from app.db import SessionLocal
from app.rooms import manager
from app.rooms.models import Room, RoomError, RoomPlayer

logger = logging.getLogger("app.ws")
router = APIRouter(tags=["rooms-ws"])

MAX_FRAME_BYTES = 4096
CHAT_MAX_LENGTH = 200
CHAT_WINDOW_SECONDS = 10
CHAT_MAX_MESSAGES = 8


def _load_user(token: str | None):
    """在同步会话里读取用户（放到线程池执行，不阻塞事件循环）。"""
    db = SessionLocal()
    try:
        return sessions.load_user_by_token(db, token)
    finally:
        db.close()


async def _error(ws: WebSocket, message: str, code: str) -> None:
    await ws.send_json({"type": "error", "message": message, "code": code})


async def _handle_message(ws: WebSocket, room: Room, player: RoomPlayer, raw: str) -> None:
    if len(raw) > MAX_FRAME_BYTES:
        await _error(ws, "消息过长", "too_large")
        return

    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        await _error(ws, "消息格式错误", "bad_json")
        return

    if not isinstance(payload, dict):
        await _error(ws, "消息格式错误", "bad_json")
        return

    kind = payload.get("type")

    if kind == "ping":
        await manager.send(player, {"type": "pong", "ts": int(time.time() * 1000)})
        return

    if kind == "chat":
        text = str(payload.get("text") or "").strip()
        if not text:
            return
        if len(text) > CHAT_MAX_LENGTH:
            await _error(ws, f"消息最多 {CHAT_MAX_LENGTH} 个字符", "chat_too_long")
            return
        now = time.monotonic()
        player.chat_times = [t for t in player.chat_times if now - t < CHAT_WINDOW_SECONDS]
        if len(player.chat_times) >= CHAT_MAX_MESSAGES:
            await _error(ws, "发送太快了，休息一下", "chat_rate_limited")
            return
        player.chat_times.append(now)
        message = manager.add_chat(room, player, text)
        await manager.broadcast(room, message)
        return

    if kind == "start":
        try:
            await manager.start_game(room, player.user_id)
        except RoomError as exc:
            await _error(ws, exc.message, exc.code)
        return

    if kind == "game":
        data = payload.get("data")
        if isinstance(data, dict):
            await manager.handle_game_message(room, player, data)
        return

    if kind == "leave":
        await manager.leave(room, player.user_id, reason="left")
        await ws.close(code=4000)
        return

    await _error(ws, f"未知消息类型: {kind}", "unknown_type")


async def _handle_disconnect(room: Room, player: RoomPlayer, ws: WebSocket) -> None:
    # 只有当前连接仍是房间里的那条时才标记断线，避免重连后被旧连接覆盖
    current = room.players.get(player.user_id)
    if current is None or current is not player:
        return
    if current.ws is not ws:
        return

    current.connected = False
    current.ws = None
    current.disconnected_at = time.monotonic()
    room.last_active = time.monotonic()
    await manager.broadcast(room, {
        "type": "player_disconnected",
        "user_id": current.user_id,
        "nickname": current.nickname,
    })


@router.websocket("/ws/rooms/{room_id}")
async def room_socket(websocket: WebSocket, room_id: str) -> None:
    await websocket.accept()

    token = websocket.cookies.get(settings.session_cookie_name)
    user = await run_in_threadpool(_load_user, token)
    if user is None:
        # 明确告诉前端是未登录，而不是连接异常
        await _error(websocket, "请先登录", "unauthorized")
        await websocket.close(code=4401)
        return

    room = manager.get(room_id)
    if room is None:
        await _error(websocket, "房间不存在或已解散", "not_found")
        await websocket.close(code=4404)
        return

    joined = False
    player = room.players.get(user.id)
    if player is None:
        try:
            player = await manager.join(room, user)
            joined = True
        except RoomError as exc:
            await _error(websocket, exc.message, exc.code)
            await websocket.close(code=4409)
            return

    async with room.lock:
        player.ws = websocket
        player.connected = True
        player.disconnected_at = None
        room.last_active = time.monotonic()

    await websocket.send_json({
        "type": "welcome",
        "room": room.snapshot(user.id),
        "chat": room.chat,
        "joined": joined,
        "game_state": manager.public_game_state(room),
    })

    if joined:
        await manager.broadcast(room, {"type": "player_joined", "player": player.public()}, exclude=[user.id])
    else:
        await manager.broadcast(room, {"type": "player_reconnected", "player": player.public()}, exclude=[user.id])

    logger.info("玩家 %s 进入房间 %s（重连=%s）", user.username, room.id, not joined)

    try:
        while True:
            raw = await websocket.receive_text()
            await _handle_message(websocket, room, player, raw)
    except WebSocketDisconnect:
        pass
    except RuntimeError:
        # 房间被解散时服务端会主动关闭连接，这里不再当作异常处理
        logger.debug("房间 %s 的连接已被服务端关闭", room.id)
    except Exception:  # noqa: BLE001 - 单个连接异常不能影响服务
        logger.exception("房间 %s 的 WebSocket 连接异常", room.id)
    finally:
        await _handle_disconnect(room, player, websocket)
