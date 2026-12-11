"""贪吃蛇游戏端到端测试（容器内运行）：

    docker cp scripts/test_snake.py gp-api:/tmp/test_snake.py
    docker compose exec -T api python /tmp/test_snake.py
"""

import asyncio
import json
import time
import urllib.error
import urllib.request

import websockets

BASE = "http://localhost:8000"
WS = "ws://localhost:8000"
SUFFIX = str(int(time.time()) % 100000)
results = []


def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (f"  -> {detail}" if detail and not cond else ""))


def http(method, path, body=None, cookie=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if cookie:
        req.add_header("Cookie", f"gp_session={cookie}")
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw = resp.read().decode()
            return resp.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode()
        try:
            return exc.code, json.loads(raw)
        except json.JSONDecodeError:
            return exc.code, raw


def register(username):
    status, body = http("POST", "/api/auth/register", {"username": username, "password": "test123456"})
    assert status == 201, (status, body)
    req = urllib.request.Request(
        BASE + "/api/auth/login",
        data=json.dumps({"username": username, "password": "test123456"}).encode(),
        method="POST",
    )
    req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req) as resp:
        raw = resp.headers.get("Set-Cookie", "")
    return raw.split("gp_session=", 1)[1].split(";", 1)[0], body["user"]


async def connect(room_id, cookie):
    try:
        return await websockets.connect(
            f"{WS}/ws/rooms/{room_id}", additional_headers={"Cookie": f"gp_session={cookie}"}
        )
    except TypeError:
        return await websockets.connect(
            f"{WS}/ws/rooms/{room_id}", extra_headers={"Cookie": f"gp_session={cookie}"}
        )


async def recv_json(ws, timeout=5.0):
    return json.loads(await asyncio.wait_for(ws.recv(), timeout=timeout))


async def wait_type(ws, wanted, timeout=6.0):
    end = time.monotonic() + timeout
    while True:
        left = end - time.monotonic()
        if left <= 0:
            raise AssertionError(f"等待 {wanted} 超时")
        msg = await recv_json(ws, timeout=left)
        if msg.get("type") == wanted:
            return msg


async def main():
    ta, user_a = register(f"snakea_{SUFFIX}")
    tb, user_b = register(f"snakeb_{SUFFIX}")

    status, body = http("POST", "/api/rooms", {"game_slug": "snake_arena", "max_players": 2}, cookie=ta)
    check("创建贪吃蛇房间", status == 201, f"{status} {body}")
    room = body["id"]

    wa = await connect(room, ta)
    await wait_type(wa, "welcome")
    wb = await connect(room, tb)
    await wait_type(wb, "welcome")

    # 单人房间不能开局
    tc, _ = register(f"snakec_{SUFFIX}")
    status, body = http("POST", "/api/rooms", {"game_slug": "snake_arena", "max_players": 2}, cookie=tc)
    solo_room = body["id"]
    wc = await connect(solo_room, tc)
    await wait_type(wc, "welcome")
    await wc.send(json.dumps({"type": "start"}))
    err = await wait_type(wc, "error")
    check("单人不能开始游戏", err["code"] == "not_enough_players", str(err))

    # 非房主不能开始
    await wb.send(json.dumps({"type": "start"}))
    err = await wait_type(wb, "error")
    check("非房主不能开始游戏", err["code"] == "not_host", str(err))

    # 房主开始
    await wa.send(json.dumps({"type": "start"}))
    started_a = await wait_type(wa, "game_started")
    started_b = await wait_type(wb, "game_started")
    check("双方收到 game_started", started_a["game"] == "snake_arena" and started_b["game"] == "snake_arena")

    state = await wait_type(wa, "game_state")
    s = state["state"]
    check("状态包含网格尺寸", s["w"] == 36 and s["h"] == 26, str(s)[:120])
    check("状态包含 2 名玩家", len(s["players"]) == 2, str(len(s["players"])))
    check("有光点食物", len(s["food"]) > 0, str(len(s["food"])))
    check("初始倒计时接近 120 秒", 110 <= s["remaining"] <= 120, str(s["remaining"]))

    # 方向输入：让 A 向上撞墙出局
    await wa.send(json.dumps({"type": "game", "data": {"type": "dir", "dir": "up"}}))
    game_over = await wait_type(wa, "game_over", timeout=20)
    over_b = await wait_type(wb, "game_over", timeout=20)
    check("双方收到 game_over", game_over["reason"] == "last_alive", str(game_over["reason"]))
    check("B 也收到结果", len(over_b["results"]) == 2, str(over_b))

    rows = {r["user_id"]: r for r in game_over["results"]}
    check("出局玩家标记为未存活", rows[user_a["id"]]["alive"] is False, str(rows[user_a["id"]]))
    check("存活玩家获胜", rows[user_a["id"]]["rank"] == 2 and rows[user_b["id"]]["rank"] == 1, str(rows))

    # 再来一局
    await wa.send(json.dumps({"type": "start"}))
    again = await wait_type(wa, "game_started")
    check("结束后可以再来一局", again["game"] == "snake_arena")
    state2 = await wait_type(wa, "game_state")
    check("新一局状态重置", state2["state"]["tick"] <= 2 and not state2["state"]["over"], str(state2["state"]["tick"]))

    # 重连时能拿到游戏状态
    await wb.close()
    await wait_type(wa, "player_disconnected")
    wb2 = await connect(room, tb)
    welcome = await wait_type(wb2, "welcome")
    check("重连 welcome 带游戏状态", welcome.get("game_state") is not None and welcome["game_state"]["over"] is False, str(welcome.get("game_state"))[:80])
    await wait_type(wa, "player_reconnected")

    # 清理
    http("DELETE", f"/api/rooms/{room}", cookie=ta)
    await wa.close()
    await wb2.close()
    await wc.close()

    failed = [r for r in results if not r[1]]
    print(f"\n总计 {len(results)} 项，失败 {len(failed)} 项")
    return 1 if failed else 0


raise SystemExit(asyncio.run(main()))
