"""对局记录与用户统计测试。

    docker cp scripts/test_records.py gp-api:/tmp/test_records.py
    docker compose exec -T api python /tmp/test_records.py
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


class Client:
    def __init__(self, ws):
        self.ws = ws
        self.queue: asyncio.Queue = asyncio.Queue()
        self.task = asyncio.create_task(self._pump())

    async def _pump(self):
        try:
            while True:
                self.queue.put_nowait(json.loads(await self.ws.recv()))
        except Exception:  # noqa: BLE001
            pass

    async def send(self, payload: dict):
        await self.ws.send(json.dumps(payload))

    async def wait_type(self, wanted: str, timeout: float = 8.0) -> dict:
        end = time.monotonic() + timeout
        while True:
            left = end - time.monotonic()
            if left <= 0:
                raise AssertionError(f"等待 {wanted} 超时")
            msg = await asyncio.wait_for(self.queue.get(), timeout=left)
            if msg.get("type") == wanted:
                return msg

    async def close(self):
        self.task.cancel()
        await self.ws.close()


async def connect(room_id, cookie) -> Client:
    try:
        ws = await websockets.connect(
            f"{WS}/ws/rooms/{room_id}", additional_headers={"Cookie": f"gp_session={cookie}"}
        )
    except TypeError:
        ws = await websockets.connect(
            f"{WS}/ws/rooms/{room_id}", extra_headers={"Cookie": f"gp_session={cookie}"}
        )
    return Client(ws)


async def main():
    ta, user_a = register(f"reca_{SUFFIX}")
    tb, user_b = register(f"recb_{SUFFIX}")

    status, body = http("POST", "/api/rooms", {"game_slug": "snake_arena", "max_players": 2}, cookie=ta)
    assert status == 201, (status, body)
    room = body["id"]

    wa = await connect(room, ta)
    await wa.wait_type("welcome")
    wb = await connect(room, tb)
    await wb.wait_type("welcome")

    await wa.send({"type": "start"})
    await wa.wait_type("game_started")
    await wb.wait_type("game_started")

    # A 向上撞墙出局，B 存活获胜
    await wa.send({"type": "game", "data": {"type": "dir", "dir": "up"}})
    await wa.wait_type("game_over", timeout=20)

    # 结果入库是后台线程，轮询等待（最多 8 秒）
    stats_a = {}
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        _, stats_a = http("GET", "/api/users/me/stats", cookie=ta)
        if stats_a.get("games_played"):
            break
        await asyncio.sleep(0.3)

    stats_a_status, stats_a = http("GET", "/api/users/me/stats", cookie=ta)
    stats_b_status, stats_b = http("GET", "/api/users/me/stats", cookie=tb)
    check("统计接口 200", stats_a_status == 200 and stats_b_status == 200, f"{stats_a_status}/{stats_b_status}")
    check("A 对局数 +1", stats_a.get("games_played") == 1, str(stats_a))
    check("A 没有胜场", stats_a.get("wins") == 0, str(stats_a))
    check("B 有 1 胜", stats_b.get("wins") == 1, str(stats_b))
    check("游戏时长已累计", stats_a.get("total_seconds", 0) >= 1, str(stats_a))

    hist_status, history = http("GET", "/api/users/me/history?limit=5", cookie=ta)
    check("历史接口 200", hist_status == 200, str(hist_status))
    check("历史有 1 条记录", len(history) == 1, str(history))
    if history:
        row = history[0]
        check("记录包含游戏名", row.get("game_name") == "贪吃蛇大作战", str(row))
        check("记录结果为负", row.get("result") == "lose", str(row))
        check("记录包含房间号", row.get("room_id") == room, str(row))

    # 清理
    http("DELETE", f"/api/rooms/{room}", cookie=ta)
    await wa.close()
    await wb.close()

    failed = [r for r in results if not r[1]]
    print(f"\n总计 {len(results)} 项，失败 {len(failed)} 项")
    return 1 if failed else 0


raise SystemExit(asyncio.run(main()))
