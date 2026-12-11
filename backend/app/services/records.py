"""对局记录写入与查询。"""

from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import select

from app.db import SessionLocal
from app.models.game import Game
from app.models.records import GameResult, UserStats
from app.models.user import User

logger = logging.getLogger("app.records")


def record_results(
    *, game_slug: str, room_id: str, results: list[dict[str, Any]], duration_seconds: int
) -> None:
    """把一局的结果写入 game_results 并累加用户统计。

    在独立线程里执行（由调用方用 asyncio.to_thread），失败只记日志，不影响对局。
    """
    if not results:
        return
    duration = max(0, int(duration_seconds))
    try:
        with SessionLocal() as db:
            game = db.query(Game).filter(Game.slug == game_slug).one_or_none()
            game_name = game.name if game else game_slug

            for row in results:
                user_id = row.get("user_id")
                if not user_id:
                    continue
                if db.get(User, user_id) is None:
                    continue

                score = int(row.get("score") or 0)
                result = "win" if int(row.get("rank") or 0) == 1 else "lose"

                db.add(
                    GameResult(
                        user_id=user_id,
                        game_slug=game_slug,
                        game_name=game_name,
                        room_id=room_id,
                        result=result,
                        score=score,
                        duration_seconds=duration,
                    )
                )

                stats = db.get(UserStats, user_id)
                if stats is None:
                    stats = UserStats(
                        user_id=user_id,
                        games_played=0,
                        wins=0,
                        total_score=0,
                        total_seconds=0,
                    )
                    db.add(stats)
                stats.games_played = (stats.games_played or 0) + 1
                stats.wins = (stats.wins or 0) + (1 if result == "win" else 0)
                stats.total_score = (stats.total_score or 0) + score
                stats.total_seconds = (stats.total_seconds or 0) + duration

            db.commit()
        logger.info("已记录 %d 条对局结果（游戏=%s 房间=%s）", len(results), game_slug, room_id)
    except Exception:  # noqa: BLE001 - 统计失败不能影响游戏
        logger.exception("写入对局记录失败（游戏=%s 房间=%s）", game_slug, room_id)


def get_stats(user_id: int) -> dict:
    with SessionLocal() as db:
        stats = db.get(UserStats, user_id)
        if stats is None:
            return {"games_played": 0, "wins": 0, "total_score": 0, "total_seconds": 0}
        return {
            "games_played": stats.games_played,
            "wins": stats.wins,
            "total_score": stats.total_score,
            "total_seconds": stats.total_seconds,
        }


def get_history(user_id: int, limit: int = 20) -> list[dict]:
    with SessionLocal() as db:
        rows = (
            db.execute(
                select(GameResult)
                .where(GameResult.user_id == user_id)
                .order_by(GameResult.id.desc())
                .limit(limit)
            )
            .scalars()
            .all()
        )
        return [
            {
                "id": row.id,
                "game_slug": row.game_slug,
                "game_name": row.game_name,
                "room_id": row.room_id,
                "result": row.result,
                "score": row.score,
                "duration_seconds": row.duration_seconds,
                "created_at": row.created_at.isoformat() + "Z" if row.created_at else None,
            }
            for row in rows
        ]
