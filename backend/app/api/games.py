"""游戏列表与详情接口。

数据来源是启动时扫描得到的游戏注册表，不是硬编码数组。
"""

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.games import registry
from app.rooms import manager

router = APIRouter(tags=["games"])


class GameOut(BaseModel):
    slug: str
    name: str
    summary: str
    type: str
    cover: str
    version: str
    min_players: int
    max_players: int
    status: str
    tags: list[str] = Field(default_factory=list)
    online: int = 0


def _to_out(slug: str) -> GameOut:
    meta = registry.get(slug)
    if meta is None:
        raise HTTPException(status_code=404, detail="游戏不存在")
    # 在线人数来自房间管理器（阶段四接入）
    return GameOut(
        slug=meta.slug,
        name=meta.name,
        summary=meta.summary,
        type=meta.type,
        cover=meta.cover,
        version=meta.version,
        min_players=meta.min_players,
        max_players=meta.max_players,
        status=meta.status,
        tags=meta.tags,
        online=manager.player_count(meta.slug),
    )


@router.get("/games", response_model=list[GameOut])
def list_games() -> list[GameOut]:
    return [_to_out(meta.slug) for meta in registry.list()]


@router.get("/games/{slug}", response_model=GameOut)
def get_game(slug: str) -> GameOut:
    return _to_out(slug)
