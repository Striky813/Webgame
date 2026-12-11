"""演示/测试用机器人：自动找到房间、加入，并在游戏里模拟操作。

环境变量：
    ROOM_BOT_GAME=snake_arena|orb_arena   找哪个游戏的房间（默认 snake_arena）
    ROOM_BOT_MODE=auto|suicide             suicide 时贪吃蛇不转向，用于快速看到结算

在 api 容器内运行：
    docker cp scripts/room_bot.py gp-api:/tmp/room_bot.py
    docker compose exec -T -e ROOM_BOT_GAME=orb_arena api python /tmp/room_bot.py
"""

import asyncio
import json
import math
import os
import time
import urllib.error
import urllib.request

import websockets

BASE = "http://localhost:8000"
WS = "ws://localhost:8000"
USERNAME = "teammate"
PASSWORD = "demo123456"
GAME = os.environ.get("ROOM_BOT_GAME", "snake_arena")
MODE = os.environ.get("ROOM_BOT_MODE", "auto")

DIRS = {"up": (0, -1), "down": (0, 1), "left": (-1, 0), "right": (1, 0)}
ROTATE = {"up": "right", "right": "down", "down": "left", "left": "up"}


def http(method, path, body=None, cookie=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if cookie:
        req.add_header("Cookie", f"gp_session={cookie}")
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw = resp.read().decode()
            return resp.status, json.loads(raw) if raw else None, dict(resp.headers)
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode()
        try:
            return exc.code, json.loads(raw), dict(exc.headers)
        except json.JSONDecodeError:
            return exc.code, raw, dict(exc.headers)


def login_or_register():
    status, body, headers = http(
        "POST", "/api/auth/register", {"username": USERNAME, "password": PASSWORD, "nickname": "队友小蓝"}
    )
    if status == 409:
        status, body, headers = http("POST", "/api/auth/login", {"username": USERNAME, "password": PASSWORD})
        assert status == 200, (status, body)
        raw_cookie = headers.get("set-cookie") or headers.get("Set-Cookie")
        token = raw_cookie.split("gp_session=", 1)[1].split(";", 1)[0]
    else:
        assert status == 201, (status, body)
        token = headers.get("set-cookie", "").split("gp_session=", 1)[1].split(";", 1)[0]
    return token, body["user"]


def choose_dir(my_player: dict, state: dict) -> str | None:
    head = my_player["segments"][0]
    current = my_player.get("dir", "right")
    occupied = set()
    for piece in state["players"]:
        segs = piece["segments"]
        for cell in segs[:-1] if len(segs) > 1 else segs:
            occupied.add((cell[0], cell[1]))

    candidates = [current]
    turn = current
    for _ in range(3):
        turn = ROTATE[turn]
        candidates.append(turn)

    for name in candidates:
        dx, dy = DIRS[name]
        nxt = (head[0] + dx, head[1] + dy)
        if not (0 <= nxt[0] < state["w"] and 0 <= nxt[1] < state["h"]):
            continue
        if nxt in occupied:
            continue
        return name
    return None


async def main():
    token, user = login_or_register()
    print("bot 登录:", user["nickname"], user["id"])

    room_id = None
    deadline = time.time() + 90
    while time.time() < deadline:
        status, rooms, _ = http("GET", f"/api/rooms?game={GAME}")
        alive = [r for r in rooms if r.get("connected_count", 0) >= 1] if status == 200 else []
        if alive:
            room_id = alive[0]["id"]
            break
        await asyncio.sleep(1)

    if room_id is None:
        print("没有找到房间，退出")
        return

    print("bot 加入房间", room_id, "游戏", GAME)
    try:
        ws = await websockets.connect(
            f"{WS}/ws/rooms/{room_id}", additional_headers={"Cookie": f"gp_session={token}"}
        )
    except TypeError:
        ws = await websockets.connect(
            f"{WS}/ws/rooms/{room_id}", extra_headers={"Cookie": f"gp_session={token}"}
        )

    welcomed = False
    chatted = False
    last_move = 0.0
    current_game = GAME
    end = time.time() + 300

    while time.time() < end:
        try:
            msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=8))
        except asyncio.TimeoutError:
            await ws.send(json.dumps({"type": "ping"}))
            continue

        kind = msg.get("type")
        if kind == "welcome":
            welcomed = True
            current_game = msg["room"].get("game_slug", GAME)
            print("bot 进入房间，玩家数:", len(msg["room"]["players"]))
        elif kind == "game_started":
            print("bot 收到 game_started")
        elif kind == "game_state":
            st = msg["state"]
            if current_game == "orb_arena":
                # 3D 测试：绕圈走动，让画面里能看到另一个玩家在动
                now = time.monotonic()
                if now - last_move > 0.35:
                    angle = now * 1.1
                    await ws.send(json.dumps({
                        "type": "game",
                        "data": {"type": "move", "x": round(math.cos(angle), 2), "z": round(math.sin(angle), 2)},
                    }))
                    last_move = now
            elif MODE != "suicide":
                me = next((p for p in st["players"] if p["user_id"] == user["id"]), None)
                if me and me["alive"] and not st.get("over"):
                    direction = choose_dir(me, st)
                    if direction and direction != me.get("dir"):
                        await ws.send(json.dumps({"type": "game", "data": {"type": "dir", "dir": direction}}))
        elif kind == "game_over":
            print("bot 收到 game_over")
        elif kind == "room_closed":
            break

        if welcomed and not chatted:
            chatted = True
            await asyncio.sleep(0.6)
            await ws.send(json.dumps({"type": "chat", "text": "我进来了，房主可以开始吗？"}))

    await ws.close()
    print("bot 退出")


asyncio.run(main())
