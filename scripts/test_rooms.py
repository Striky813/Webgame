"""房间系统与 WebSocket 端到端测试。

在 api 容器内运行（容器里带 websockets）：
    docker cp scripts/test_rooms.py gp-api:/tmp/test_rooms.py
    docker compose exec -T api python /tmp/test_rooms.py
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
    req = urllib.request.Request(BASE + "/api/auth/login", data=json.dumps({"username": username, "password": "test123456"}).encode(), method="POST")
    req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req) as resp:
        raw = resp.headers.get("Set-Cookie", "")
    token = raw.split("gp_session=", 1)[1].split(";", 1)[0]
    return token, body["user"]


async def connect(room_id, cookie=None, **kwargs):
    headers = kwargs.pop("headers", {})
    if cookie:
        headers["Cookie"] = f"gp_session={cookie}"
    try:
        return await websockets.connect(f"{WS}/ws/rooms/{room_id}", additional_headers=headers, **kwargs)
    except TypeError:
        return await websockets.connect(f"{WS}/ws/rooms/{room_id}", extra_headers=headers, **kwargs)


async def recv_json(ws, timeout=3.0):
    return json.loads(await asyncio.wait_for(ws.recv(), timeout=timeout))


async def wait_type(ws, wanted, timeout=3.0):
    end = time.monotonic() + timeout
    while True:
        left = end - time.monotonic()
        if left <= 0:
            raise AssertionError(f"等待 {wanted} 超时")
        msg = await recv_json(ws, timeout=left)
        if msg.get("type") == wanted:
            return msg


async def main():
    ta, user_a = register(f"rooma_{SUFFIX}")
    tb, user_b = register(f"roomb_{SUFFIX}")
    tc, user_c = register(f"roomc_{SUFFIX}")

    # 1. 创建房间
    status, body = http("POST", "/api/rooms", {"game_slug": "snake_arena", "max_players": 2}, cookie=ta)
    check("房主创建房间 201", status == 201, f"{status} {body}")
    room_a = body["id"]
    check("房间号 6 位", len(room_a) == 6 and room_a.isalnum(), room_a)

    # 2. 房主进入 WebSocket
    wa = await connect(room_a, ta)
    welcome = await wait_type(wa, "welcome")
    check("房主 WS 收到 welcome", welcome["room"]["id"] == room_a, str(welcome)[:120])
    check("welcome 中人数为 1", len(welcome["room"]["players"]) == 1, str(welcome["room"])[:120])

    # 3. 第二人加入
    wb = await connect(room_a, tb)
    wb_welcome = await wait_type(wb, "welcome")
    event = await wait_type(wa, "player_joined")
    check("A 收到 player_joined", event["player"]["username"] == f"roomb_{SUFFIX}", str(event))
    check("B 的 welcome 人数为 2", len(wb_welcome["room"]["players"]) == 2, str(wb_welcome)[:120])

    # 4. 聊天广播
    await wb.send(json.dumps({"type": "chat", "text": "你好房间"}))
    chat = await wait_type(wa, "chat")
    check("聊天广播到房主", chat["text"] == "你好房间" and chat["nickname"] == user_b["nickname"], str(chat))
    chat_echo = await wait_type(wb, "chat")
    check("发送者也能收到自己的消息", chat_echo["text"] == "你好房间", str(chat_echo))

    # 5. 房间隔离：另一个房间的聊天不会串台
    status, body = http("POST", "/api/rooms", {"game_slug": "orb_arena", "max_players": 4}, cookie=tc)
    room_c = body["id"]
    wc = await connect(room_c, tc)
    await wait_type(wc, "welcome")
    await wb.send(json.dumps({"type": "chat", "text": "A房间消息"}))
    await wait_type(wa, "chat")
    leaked = False
    try:
        msg = await recv_json(wc, timeout=1.5)
        leaked = msg.get("type") == "chat"
    except asyncio.TimeoutError:
        pass
    check("不同房间消息隔离", not leaked, "C 房间收到了 A 房间的消息")

    # 6. 伪造房间号无效：消息只会在连接绑定的房间广播
    await wb.send(json.dumps({"type": "chat", "room_id": room_c, "text": "伪造房间号"}))
    forged = await wait_type(wa, "chat")
    check("伪造 room_id 只在当前连接房间广播", forged["text"] == "伪造房间号", str(forged))
    leaked = False
    try:
        msg = await recv_json(wc, timeout=1.5)
        leaked = msg.get("type") == "chat"
    except asyncio.TimeoutError:
        pass
    check("伪造 room_id 不会串到目标房间", not leaked)

    # 7. 人数上限
    wc_full = await connect(room_a, tc)
    overflow = await wait_type(wc_full, "error")
    check("超过人数上限被拒绝", overflow["code"] == "room_full", str(overflow))
    await wc_full.close()

    # 8. 开始游戏：非房主 / 房主
    await wb.send(json.dumps({"type": "start"}))
    err = await wait_type(wb, "error")
    check("非房主不能开始游戏", err["code"] == "not_host", str(err))
    await wa.send(json.dumps({"type": "start"}))
    started = await wait_type(wa, "game_started")
    check("房主开始游戏成功", started["game"] == "snake_arena", str(started))
    gs = await wait_type(wa, "game_state")
    check("开始后收到游戏状态", gs["state"]["w"] == 36 and len(gs["state"]["players"]) == 2, str(gs)[:80])

    # 9. 断线与重连
    await wb.close()
    dropped = await wait_type(wa, "player_disconnected")
    check("A 收到 player_disconnected", dropped["user_id"] == user_b["id"], str(dropped))

    wb2 = await connect(room_a, tb)
    reconnected = await wait_type(wa, "player_reconnected")
    check("A 收到 player_reconnected", reconnected["player"]["user_id"] == user_b["id"], str(reconnected))

    # 10. 主动离开
    await wb2.send(json.dumps({"type": "leave"}))
    left = await wait_type(wa, "player_left")
    check("A 收到 player_left", left["user_id"] == user_b["id"], str(left))

    # 11. 房主解散房间
    status, _ = http("DELETE", f"/api/rooms/{room_a}", cookie=ta)
    check("房主解散房间 200", status == 200, str(status))
    closed = await wait_type(wa, "room_closed")
    check("收到 room_closed", closed["reason"] == "host_closed", str(closed))
    status, _ = http("GET", f"/api/rooms/{room_a}")
    check("解散后房间详情 404", status == 404, str(status))

    # 12. 未登录连接被拒绝
    wg = await connect(room_c)
    err = await wait_type(wg, "error")
    check("游客 WS 被拒绝（unauthorized）", err["code"] == "unauthorized", str(err))
    try:
        await wg.recv()
    except websockets.exceptions.ConnectionClosed as exc:
        check("游客 WS 关闭码 4401", exc.code == 4401, str(exc.code))

    # 13. 在线人数出现在游戏接口
    status, games = http("GET", "/api/games")
    snake = next(g for g in games if g["slug"] == "snake_arena")
    check("游戏接口返回在线人数字段", "online" in snake, str(snake))

    # 14. 清理
    await wa.close()
    await wc.close()

    failed = [r for r in results if not r[1]]
    print(f"\n总计 {len(results)} 项，失败 {len(failed)} 项")
    return 1 if failed else 0


raise SystemExit(asyncio.run(main()))
