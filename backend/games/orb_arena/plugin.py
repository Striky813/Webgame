"""光球竞技场（3D 走路测试场）：服务器负责位置，客户端负责渲染与插值。

玩法很简单：60 秒内用 WASD/方向键在场地里走动，按移动距离排名。
主要用途是验证 Three.js 接入、模型加载、20Hz 位置同步与客户端插值。
"""

from __future__ import annotations

import math
import time

from app.games.plugin import GameContext, GamePlugin, PlayerView

DURATION = 60.0
ARENA = 16.0          # 场地半径（正方形 32×32）
SPEED = 4.6           # 单位/秒
COLORS = ["#6c8cff", "#45d68b", "#ff7ad9", "#ffd166", "#8ce2ff", "#ff9c9f", "#c6ff8c", "#b48cff"]


class Plugin(GamePlugin):
    tick_interval = 0.05  # 20Hz

    def create_state(self, ctx: GameContext) -> dict:
        players = sorted(ctx.players(), key=lambda p: p.user_id)
        state: dict = {
            "start": time.monotonic(),
            "last": time.monotonic(),
            "over": False,
            "reason": None,
            "tick": 0,
            "players": {},
        }
        for index, player in enumerate(players):
            angle = (index / max(1, len(players))) * math.tau + 0.35
            radius = 6.0
            state["players"][player.user_id] = {
                "name": player.nickname,
                "color": COLORS[index % len(COLORS)],
                "x": round(math.cos(angle) * radius, 3),
                "z": round(math.sin(angle) * radius, 3),
                "yaw": round(angle + math.pi / 2, 3),
                "ix": 0.0,
                "iz": 0.0,
                "moving": False,
                "distance": 0.0,
            }
        return state

    async def on_start(self, ctx: GameContext, state: dict) -> None:
        ctx.log("竞技场开始，玩家 %d 人", len(state["players"]))
        await ctx.broadcast({"type": "game_state", "state": self.public_state(ctx, state)})

    async def on_message(self, ctx: GameContext, state: dict, player: PlayerView, data: dict) -> None:
        kind = data.get("type")
        if kind == "sync":
            await ctx.send_to(player.user_id, {"type": "game_state", "state": self.public_state(ctx, state)})
            return
        if kind == "ping":
            # 客户端用它测往返延迟；不参与游戏逻辑
            await ctx.send_to(player.user_id, {"type": "game_event", "event": "pong", "t": data.get("t")})
            return
        if kind != "move" or state["over"]:
            return

        piece = state["players"].get(player.user_id)
        if piece is None:
            return
        try:
            ix = float(data.get("x", 0))
            iz = float(data.get("z", 0))
        except (TypeError, ValueError):
            return
        # 归一化，避免斜向移动更快；服务器只接受 -1..1
        length = math.hypot(ix, iz)
        if length > 1.0:
            ix, iz = ix / length, iz / length
        piece["ix"] = max(-1.0, min(1.0, ix))
        piece["iz"] = max(-1.0, min(1.0, iz))

    async def on_tick(self, ctx: GameContext, state: dict) -> None:
        if state["over"]:
            return

        now = time.monotonic()
        dt = min(0.15, max(0.01, now - state["last"]))
        state["last"] = now
        state["tick"] += 1

        if now - state["start"] >= DURATION:
            await self._finish(ctx, state, "time")
            return

        for piece in state["players"].values():
            ix, iz = piece["ix"], piece["iz"]
            moving = abs(ix) > 0.01 or abs(iz) > 0.01
            piece["moving"] = moving
            if not moving:
                continue

            piece["x"] = round(max(-ARENA, min(ARENA, piece["x"] + ix * SPEED * dt)), 3)
            piece["z"] = round(max(-ARENA, min(ARENA, piece["z"] + iz * SPEED * dt)), 3)
            piece["yaw"] = round(math.atan2(ix, iz), 3)
            piece["distance"] = round(piece["distance"] + SPEED * dt, 2)

        await ctx.broadcast({"type": "game_state", "state": self.public_state(ctx, state)})

    async def on_player_leave(
        self, ctx: GameContext, state: dict, player: PlayerView, permanent: bool
    ) -> None:
        if not permanent or state["over"]:
            return
        state["players"].pop(player.user_id, None)
        if not state["players"]:
            await ctx.finish([], "empty")

    def _results(self, state: dict) -> list[dict]:
        rows = sorted(state["players"].items(), key=lambda kv: -kv[1]["distance"])
        return [
            {
                "rank": index,
                "user_id": user_id,
                "nickname": piece["name"],
                "score": int(round(piece["distance"])),
                "unit": "米",
                "alive": True,
            }
            for index, (user_id, piece) in enumerate(rows, start=1)
        ]

    async def _finish(self, ctx: GameContext, state: dict, reason: str) -> None:
        if state["over"]:
            return
        state["over"] = True
        state["reason"] = reason
        results = self._results(state)
        ctx.log("竞技场结束（%s），第一名=%s", reason, results[0]["nickname"] if results else "无")
        await ctx.broadcast({"type": "game_state", "state": self.public_state(ctx, state)})
        await ctx.finish(results, reason)

    def public_state(self, ctx: GameContext, state: dict) -> dict:
        remaining = max(0, int(DURATION - (time.monotonic() - state["start"])))
        return {
            "arena": ARENA,
            "tick": state["tick"],
            "tick_ms": int(self.tick_interval * 1000),
            "remaining": remaining,
            "over": state["over"],
            "reason": state["reason"],
            "players": [
                {
                    "user_id": user_id,
                    "nickname": piece["name"],
                    "color": piece["color"],
                    "x": piece["x"],
                    "z": piece["z"],
                    "yaw": piece["yaw"],
                    "moving": piece["moving"],
                    "distance": piece["distance"],
                }
                for user_id, piece in state["players"].items()
            ],
        }
