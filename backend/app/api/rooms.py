"""房间 REST 接口：列表、创建、详情、离开、解散。

实时通信走 /ws/rooms/{room_id}，这里只负责页面需要的查询与生命周期操作。
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import get_optional_user, require_user
from app.games import registry
from app.models.user import User
from app.rooms import manager
from app.rooms.models import RoomError

logger = logging.getLogger("app.rooms.api")
router = APIRouter(prefix="/rooms", tags=["rooms"])


class CreateRoomIn(BaseModel):
    game_slug: str
    max_players: int | None = Field(default=None, ge=2, le=10)


@router.get("")
def list_rooms(game: str | None = None) -> list[dict]:
    return [room.summary() for room in manager.list(game)]


@router.get("/mine")
def my_room(user: User | None = Depends(get_optional_user)) -> dict:
    if user is None:
        return {"room": None}
    room = manager.user_room(user.id)
    return {"room": room.summary() if room else None}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_room(
    payload: CreateRoomIn,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> dict:
    meta = registry.get(payload.game_slug)
    if meta is None:
        raise HTTPException(status_code=404, detail="游戏不存在")
    try:
        room = manager.create(meta, user, payload.max_players)
    except RoomError as exc:
        raise HTTPException(status_code=409, detail=exc.message) from exc
    return {"room": room.summary(), "id": room.id}


@router.get("/{room_id}")
def room_detail(
    room_id: str,
    user: User | None = Depends(get_optional_user),
) -> dict:
    room = manager.get(room_id)
    if room is None:
        raise HTTPException(status_code=404, detail="房间不存在或已解散")
    return {"room": room.snapshot(user.id if user else None)}


@router.post("/{room_id}/leave")
async def leave_room(
    room_id: str,
    user: User = Depends(require_user),
) -> dict:
    room = manager.get(room_id)
    if room is None:
        raise HTTPException(status_code=404, detail="房间不存在或已解散")
    await manager.leave(room, user.id, reason="left")
    return {"ok": True}


@router.delete("/{room_id}")
async def close_room(
    room_id: str,
    user: User = Depends(require_user),
) -> dict:
    room = manager.get(room_id)
    if room is None:
        raise HTTPException(status_code=404, detail="房间不存在或已解散")
    if room.host_id != user.id:
        raise HTTPException(status_code=403, detail="只有房主可以解散房间")
    await manager.close(room, reason="host_closed")
    return {"ok": True}
