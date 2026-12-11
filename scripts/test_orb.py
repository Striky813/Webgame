"""光球竞技场（3D）后端测试。

    docker cp scripts/test_orb.py gp-api:/tmp/test_orb.py
    docker compose exec -T api python /tmp/test_orb.py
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
    """WebSocket 客户端：后台读取消息进队列，避免取消 recv 导致的连接异常。"""

    def __init__(self, ws):
        self.ws = ws
        self.queue: asyncio.Queue = asyncio.Queue()
        self.task = asyncio.create_task(self._pump())

    async def _pump(self):
        try:
            while True:
                raw = await self.ws.recv()
                self.queue.put_nowait(json.loads(raw))
        except Exception:  # noqa: BLE001 - 连接关闭属正常
            pass

    async def send(self, payload: dict):
        await self.ws.send(json.dumps(payload))

    async def wait_type(self, wanted: str, timeout: float = 6.0) -> dict:
        end = time.monotonic() + timeout
        while True:
            left = end - time.monotonic()
            if left <= 0:
                raise AssertionError(f"等待 {wanted} 超时")
            msg = await asyncio.wait_for(self.queue.get(), timeout=left)
            if msg.get("type") == wanted:
                return msg

    async def latest_state(self, window: float = 0.06) -> dict:
        """读空积压消息并返回最新状态（服务器 20Hz 持续推送，不能等「静默」）。"""
        last = None
        deadline = time.monotonic() + window
        while True:
            try:
                msg = self.queue.get_nowait()
            except asyncio.QueueEmpty:
                if time.monotonic() >= deadline:
                    break
                await asyncio.sleep(0.01)
                continue
            if msg.get("type") == "game_state":
                last = msg["state"]
        if last is None:
            raise AssertionError("没有收到游戏状态")
        return last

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
    ta, user_a = register(f"orba_{SUFFIX}")
    tb, user_b = register(f"orbb_{SUFFIX}")

    status, body = http("POST", "/api/rooms", {"game_slug": "orb_arena", "max_players": 4}, cookie=ta)
    check("创建 3D 房间", status == 201, f"{status} {body}")
    room = body["id"]

    wa = await connect(room, ta)
    await wa.wait_type("welcome")
    wb = await connect(room, tb)
    await wb.wait_type("welcome")

    await wa.send({"type": "start"})
    await wa.wait_type("game_started")
    await wb.wait_type("game_started")

    state = (await wa.wait_type("game_state"))["state"]
    check("状态包含场地半径", state["arena"] == 16, str(state.get("arena")))
    check("状态包含 2 名玩家位置", len(state["players"]) == 2 and "x" in state["players"][0], str(state["players"])[:120])
    check("tick_ms=50（20Hz）", state["tick_ms"] == 50, str(state["tick_ms"]))

    me = next(p for p in state["players"] if p["user_id"] == user_a["id"])
    start_x = me["x"]

    await wa.send({"type": "game", "data": {"type": "move", "x": 1, "z": 0}})
    await asyncio.sleep(1.0)
    latest = await wa.latest_state()
    me2 = next(p for p in latest["players"] if p["user_id"] == user_a["id"])
    check("移动输入生效（x 增大）", me2["x"] > start_x + 1, f"{start_x} -> {me2['x']}")
    check("yaw 朝向与移动方向一致", abs(abs(me2["yaw"]) - 1.5708) < 0.4, str(me2["yaw"]))
    check("距离在累计", me2["distance"] > 0, str(me2["distance"]))

    await wa.send({"type": "game", "data": {"type": "move", "x": 0, "z": 0}})
    await asyncio.sleep(0.4)
    p1 = next(p for p in (await wa.latest_state())["players"] if p["user_id"] == user_a["id"])
    await asyncio.sleep(0.5)
    p2 = next(p for p in (await wa.latest_state())["players"] if p["user_id"] == user_a["id"])
    check("停止输入后位置不变", p1["x"] == p2["x"] and p1["z"] == p2["z"], f"{p1} vs {p2}")
    check("停止后 moving=False", p2["moving"] is False, str(p2["moving"]))

    now_ms = int(time.time() * 1000)
    await wa.send({"type": "game", "data": {"type": "ping", "t": now_ms}})
    pong = await wa.wait_type("game_event")
    check("ping 回包带回时间戳", pong.get("event") == "pong" and pong.get("t") == now_ms, str(pong))

    await wb.close()
    await wa.wait_type("player_disconnected")
    http("DELETE", f"/api/rooms/{room}", cookie=ta)
    await wa.close()

    failed = [r for r in results if not r[1]]
    print(f"\n总计 {len(results)} 项，失败 {len(failed)} 项")
    return 1 if failed else 0


raise SystemExit(asyncio.run(main()))
