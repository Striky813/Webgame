"""贪吃蛇大作战：服务器权威的多人竞技玩法。

规则：
- 36×26 网格，服务器每 150ms 推进一格，方向由玩家输入决定（不能反向）。
- 吃到光点得 10 分并变长；撞墙、撞自己、撞别人都会出局，出局后身体化为光点。
- 最后存活的玩家获胜；若时间到（120 秒）则分数最高者获胜。

客户端只负责渲染与输入，所有位移、碰撞、计分都在这里计算。
"""

from __future__ import annotations

import random
import time

from app.games.plugin import GameContext, GamePlugin, PlayerView

W, H = 36, 26
DURATION = 120.0
MAX_FOOD = 8
FOOD_SCORE = 10

COLORS = ["#45d68b", "#ff7ad9", "#6c8cff", "#ffd166", "#8ce2ff", "#ff9c9f", "#c6ff8c", "#b48cff"]

DIRS = {
    "up": (0, -1),
    "down": (0, 1),
    "left": (-1, 0),
    "right": (1, 0),
}
DIR_NAMES = {value: name for name, value in DIRS.items()}

# 出生点：位置 + 朝向（朝场地内侧），刻意错开行列，避免开局正面对撞
SPAWNS = [
    ((4, 5), (1, 0)),
    ((W - 5, H - 6), (-1, 0)),
    ((W // 2, 3), (0, 1)),
    ((W // 2 + 6, H - 4), (0, -1)),
    ((4, H - 6), (1, 0)),
    ((W - 5, 5), (-1, 0)),
    ((10, H - 4), (0, -1)),
    ((W - 10, 3), (0, 1)),
]


class Plugin(GamePlugin):
    # 110ms 一格：比 150ms 响应更快，配合客户端插值后画面依然平滑
    tick_interval = 0.11

    # ---------- 初始化 ----------
    def create_state(self, ctx: GameContext) -> dict:
        players = sorted(ctx.players(), key=lambda p: p.user_id)
        state: dict = {
            "w": W,
            "h": H,
            "tick": 0,
            "start": time.monotonic(),
            "over": False,
            "winner": None,
            "reason": None,
            "players": {},
            "food": [],
        }
        occupied: set[tuple[int, int]] = set()

        for index, player in enumerate(players):
            (sx, sy), direction = SPAWNS[index % len(SPAWNS)]
            segments = [(sx - direction[0] * k, sy - direction[1] * k) for k in range(3)]
            segments = [(x % W, y % H) for x, y in segments]
            state["players"][player.user_id] = {
                "name": player.nickname,
                "color": COLORS[index % len(COLORS)],
                "segments": segments,
                "dir": direction,
                "pending": direction,
                "alive": True,
                "score": 0,
            }
            occupied.update(segments)

        for _ in range(MAX_FOOD):
            self._spawn_food(state, occupied)
        return state

    async def on_start(self, ctx: GameContext, state: dict) -> None:
        ctx.log("游戏开始，玩家 %d 人", len(state["players"]))
        await ctx.broadcast({"type": "game_state", "state": self.public_state(ctx, state)})

    async def on_tick(self, ctx: GameContext, state: dict) -> None:
        if state["over"]:
            return

        if time.monotonic() - state["start"] >= DURATION:
            await self._finish(ctx, state, "time")
            return

        self._step(state)
        state["tick"] += 1
        await ctx.broadcast({"type": "game_state", "state": self.public_state(ctx, state)})

        alive = [p for p in state["players"].values() if p["alive"]]
        if len(state["players"]) >= 2 and len(alive) <= 1:
            await self._finish(ctx, state, "last_alive")

    async def on_message(self, ctx: GameContext, state: dict, player: PlayerView, data: dict) -> None:
        kind = data.get("type")
        if kind == "sync":
            await ctx.send_to(player.user_id, {"type": "game_state", "state": self.public_state(ctx, state)})
            return
        if kind != "dir" or state["over"]:
            return
        direction = DIRS.get(str(data.get("dir") or ""))
        piece = state["players"].get(player.user_id)
        if direction is None or piece is None or not piece["alive"]:
            return
        piece["pending"] = direction

    async def on_player_leave(
        self, ctx: GameContext, state: dict, player: PlayerView, permanent: bool
    ) -> None:
        if not permanent or state["over"]:
            return
        state["players"].pop(player.user_id, None)
        ctx.log("玩家 %s 离开，剩余 %d 人", player.nickname, len(state["players"]))
        alive = [p for p in state["players"].values() if p["alive"]]
        if len(state["players"]) >= 2 and len(alive) <= 1:
            await self._finish(ctx, state, "last_alive")

    # ---------- 每帧推进 ----------
    def _step(self, state: dict) -> None:
        alive = [p for p in state["players"].values() if p["alive"]]
        if not alive:
            return

        food = {tuple(item) for item in state["food"]}

        # 应用待处理方向（禁止 180° 掉头）
        for piece in alive:
            pending = piece["pending"]
            current = piece["dir"]
            if (pending[0] + current[0], pending[1] + current[1]) != (0, 0):
                piece["dir"] = pending

        # 计算新蛇头
        new_heads: dict[int, tuple[int, int]] = {}
        for user_id, piece in state["players"].items():
            if not piece["alive"]:
                continue
            hx, hy = piece["segments"][0]
            dx, dy = piece["dir"]
            new_heads[user_id] = (hx + dx, hy + dy)

        # 身体占据格（尾巴会让开，所以不算尾巴）
        occupied: set[tuple[int, int]] = set()
        for piece in state["players"].values():
            if not piece["alive"] or not piece["segments"]:
                continue
            segments = piece["segments"]
            occupied.update(segments[:-1] if len(segments) > 1 else segments)

        deaths: set[int] = set()
        for user_id, (x, y) in new_heads.items():
            if not (0 <= x < W and 0 <= y < H):
                deaths.add(user_id)
            elif (x, y) in occupied:
                deaths.add(user_id)

        # 头对头：同时出局
        by_cell: dict[tuple[int, int], list[int]] = {}
        for user_id, cell in new_heads.items():
            by_cell.setdefault(cell, []).append(user_id)
        for cell, users in by_cell.items():
            if len(users) > 1:
                deaths.update(users)

        for user_id in deaths:
            piece = state["players"][user_id]
            piece["alive"] = False
            # 身体化成光点，给存活玩家一点空间
            for cell in piece["segments"][:8]:
                if cell not in food and 0 <= cell[0] < W and 0 <= cell[1] < H:
                    state["food"].append([cell[0], cell[1]])
                    food.add(cell)
            piece["segments"] = []

        # 移动 / 吃食物
        for user_id, cell in new_heads.items():
            piece = state["players"][user_id]
            if not piece["alive"]:
                continue
            piece["segments"].insert(0, cell)
            if cell in food:
                piece["score"] += FOOD_SCORE
                state["food"] = [item for item in state["food"] if tuple(item) != cell]
                food.discard(cell)
                self._spawn_food(state)
            else:
                piece["segments"].pop()

    def _spawn_food(self, state: dict, occupied: set[tuple[int, int]] | None = None) -> None:
        if occupied is None:
            occupied = set()
            for piece in state["players"].values():
                occupied.update(tuple(seg) for seg in piece["segments"])
            occupied.update(tuple(item) for item in state["food"])
        if len(state["food"]) >= MAX_FOOD:
            return
        for _ in range(200):
            cell = (random.randrange(W), random.randrange(H))
            if cell not in occupied:
                state["food"].append([cell[0], cell[1]])
                occupied.add(cell)
                return

    # ---------- 结束 ----------
    def _results(self, state: dict) -> list[dict]:
        rows = sorted(
            state["players"].items(),
            key=lambda kv: (-kv[1]["score"], -len(kv[1]["segments"])),
        )
        results = []
        for rank, (user_id, piece) in enumerate(rows, start=1):
            results.append({
                "rank": rank,
                "user_id": user_id,
                "nickname": piece["name"],
                "score": piece["score"],
                "alive": piece["alive"],
            })
        return results

    async def _finish(self, ctx: GameContext, state: dict, reason: str) -> None:
        if state["over"]:
            return
        state["over"] = True
        state["reason"] = reason
        results = self._results(state)
        state["winner"] = results[0]["user_id"] if results else None
        ctx.log("本局结束（%s），冠军=%s", reason, results[0]["nickname"] if results else "无")
        await ctx.broadcast({"type": "game_state", "state": self.public_state(ctx, state)})
        await ctx.finish(results, reason)

    # ---------- 序列化 ----------
    def public_state(self, ctx: GameContext, state: dict) -> dict:
        elapsed = time.monotonic() - state["start"]
        return {
            "w": state["w"],
            "h": state["h"],
            "tick": state["tick"],
            "tick_ms": int(self.tick_interval * 1000),
            "remaining": max(0, int(DURATION - elapsed)),
            "over": state["over"],
            "reason": state["reason"],
            "winner": state["winner"],
            "food": state["food"],
            "players": [
                {
                    "user_id": user_id,
                    "nickname": piece["name"],
                    "color": piece["color"],
                    "alive": piece["alive"],
                    "score": piece["score"],
                    "dir": DIR_NAMES.get(tuple(piece["dir"]), "right"),
                    "segments": [[x, y] for x, y in piece["segments"]],
                }
                for user_id, piece in state["players"].items()
            ],
        }
