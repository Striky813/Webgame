"""游戏注册系统。

平台核心不硬编码任何游戏。启动时扫描 `backend/games/<slug>/game.json`，
校验后注册到内存注册表，并同步到 MySQL 的 `games` 表（用于长期保存与后台管理）。

后续阶段：同一目录下还会有 `plugin.py`，由插件加载器动态导入。
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field, ValidationError

from app.games.loader import load_plugin
from app.games.plugin import GamePlugin

logger = logging.getLogger("app.games")

# backend/games
GAMES_DIR = Path(__file__).resolve().parents[2] / "games"


class GameMeta(BaseModel):
    """游戏元信息（来自 game.json，字段缺失时使用默认值）。"""

    slug: str = Field(pattern=r"^[a-z0-9_]{2,40}$")
    name: str = Field(min_length=1, max_length=40)
    summary: str = Field(default="", max_length=200)
    type: str = Field(default="休闲", max_length=20)
    cover: str = "/assets/img/cover-placeholder.svg"
    version: str = "0.1.0"
    min_players: int = Field(default=2, ge=1, le=32)
    max_players: int = Field(default=8, ge=1, le=32)
    # developing（开发中，不可进入）/ available（可玩）/ disabled（停用）
    status: str = Field(default="developing", pattern=r"^(developing|available|disabled)$")
    tags: list[str] = Field(default_factory=list)
    order: int = 100

    @property
    def playable(self) -> bool:
        return self.status == "available"


class GameRegistry:
    """内存中的游戏注册表。"""

    def __init__(self) -> None:
        self._games: dict[str, GameMeta] = {}
        self._plugins: dict[str, GamePlugin] = {}

    # ---------- 加载 ----------
    def load(self, games_dir: Path | None = None) -> None:
        base = games_dir or GAMES_DIR
        self._games.clear()
        self._plugins.clear()
        if not base.is_dir():
            logger.warning("游戏目录不存在: %s", base)
            return

        for game_dir in sorted(base.iterdir()):
            if not game_dir.is_dir():
                continue
            meta_file = game_dir / "game.json"
            if not meta_file.is_file():
                continue
            try:
                raw: Any = json.loads(meta_file.read_text(encoding="utf-8"))
                meta = GameMeta.model_validate(raw)
            except (json.JSONDecodeError, ValidationError) as exc:
                logger.error("游戏配置无效，已跳过 %s: %s", meta_file, exc)
                continue
            if meta.slug in self._games:
                logger.error("游戏 slug 重复，已跳过: %s", meta.slug)
                continue

            # 加载后端插件（没有 plugin.py 的游戏只能是开发中状态）
            plugin: GamePlugin | None = None
            try:
                plugin = load_plugin(game_dir)
            except Exception as exc:  # noqa: BLE001 - 单个游戏加载失败不能拖垮平台
                logger.error("游戏插件加载失败 %s: %s", game_dir.name, exc)

            if meta.status == "available" and plugin is None:
                logger.error("游戏 %s 标记为可玩但缺少 plugin.py，已自动降级为开发中", meta.slug)
                meta = meta.model_copy(update={"status": "developing"})

            self._games[meta.slug] = meta
            if plugin is not None:
                self._plugins[meta.slug] = plugin
            logger.info(
                "已注册游戏: %s (%s)%s", meta.name, meta.slug, " + 插件" if plugin else ""
            )

    # ---------- 查询 ----------
    def list(self, include_disabled: bool = False) -> list[GameMeta]:
        games = [
            g for g in self._games.values()
            if include_disabled or g.status != "disabled"
        ]
        return sorted(games, key=lambda g: (g.order, g.name))

    def get(self, slug: str) -> GameMeta | None:
        meta = self._games.get(slug)
        if meta is None or meta.status == "disabled":
            return None
        return meta

    def plugin(self, slug: str) -> GamePlugin | None:
        return self._plugins.get(slug)

    def __len__(self) -> int:
        return len(self._games)

    # ---------- 持久化 ----------
    def sync_to_database(self) -> None:
        """把磁盘上的游戏元信息同步到数据库，避免游戏列表只存在于内存。"""
        # 延迟导入，防止循环依赖
        from app.db import SessionLocal
        from app.models.game import Game

        with SessionLocal() as db:
            known: set[str] = set()
            for meta in self._games.values():
                known.add(meta.slug)
                game = db.query(Game).filter(Game.slug == meta.slug).one_or_none()
                if game is None:
                    game = Game(slug=meta.slug)
                    db.add(game)
                game.name = meta.name
                game.summary = meta.summary
                game.type = meta.type
                game.cover = meta.cover
                game.version = meta.version
                game.min_players = meta.min_players
                game.max_players = meta.max_players
                game.status = meta.status
                game.enabled = meta.status != "disabled"

            # 磁盘上已删除的游戏，标记为停用而不是直接删除（保留历史记录）
            for game in db.query(Game).all():
                if game.slug not in known:
                    game.enabled = False
                    game.status = "disabled"
            db.commit()
        logger.info("游戏元信息已同步到数据库，共 %d 条", len(self._games))


registry = GameRegistry()
