# 阶段四：房间系统与 WebSocket

## 1. 设计要点

- 房间状态**只存在内存**（`app/rooms/manager.py` 的单例），不写 MySQL，符合"最多 10 人、单进程"的规模设定。
- 一个 Uvicorn worker 管理所有房间；`entrypoint.sh` 已固定 `--workers 1`。
- 每个房间独立的 `Room` 实例持有自己的玩家字典、聊天记录与（阶段五的）游戏状态，房间之间完全隔离。
- WebSocket 连接**绑定房间**：客户端消息里的 `room_id` 会被忽略，无法向别的房间广播。

## 2. REST 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/rooms?game=<slug>` | 房间列表（公开），按创建时间倒序 |
| GET | `/api/rooms/mine` | 我当前所在房间（未登录返回 null） |
| POST | `/api/rooms` | 创建房间 `{game_slug, max_players?}`，需要登录 |
| GET | `/api/rooms/{id}` | 房间详情（含玩家列表，公开） |
| POST | `/api/rooms/{id}/leave` | 离开房间，需要登录 |
| DELETE | `/api/rooms/{id}` | 解散房间，仅房主 |

创建房间后房主自动成为房间成员，进入房间页时通过 WebSocket 绑定连接。

## 3. WebSocket 协议

地址：`/ws/rooms/{room_id}`，使用 Cookie 会话认证（未登录会收到 `unauthorized` 并关闭）。

**客户端 → 服务端**

| 消息 | 说明 |
| --- | --- |
| `{"type":"ping"}` | 心跳，服务端回 pong |
| `{"type":"chat","text":"..."}` | 聊天，200 字以内，10 秒最多 8 条 |
| `{"type":"start"}` | 开始游戏，仅房主 |
| `{"type":"leave"}` | 离开房间 |

**服务端 → 客户端**

| 消息 | 说明 |
| --- | --- |
| `welcome` | 连接成功，包含房间快照、玩家列表、聊天历史、是否首次加入 |
| `player_joined` / `player_reconnected` / `player_disconnected` | 玩家入场 / 重连 / 掉线 |
| `player_left` | 玩家离开（reason: `left` / `timeout`） |
| `host_changed` | 房主转移 |
| `chat` | 聊天消息 |
| `pong` | 心跳回应 |
| `error` | 业务错误（`code` 字段可用于前端分支） |
| `room_closed` | 房间被解散 |

错误码：`unauthorized`、`not_found`、`room_full`、`room_started`、`already_in_room`、`not_host`、`not_enough_players`、`game_not_ready`、`chat_rate_limited`、`unknown_type`。

## 4. 生命周期

| 事件 | 行为 |
| --- | --- |
| 创建 | 房主自动入房，生成 6 位房间号（去掉易混淆字符） |
| 加入 | 校验登录、房间状态、人数上限、是否已在其它房间 |
| 断线 | 玩家保留在房间，标为「重连中」，广播 `player_disconnected` |
| 重连 | 60 秒内重新连接即可恢复，广播 `player_reconnected` |
| 断线超时 | 60 秒后移出房间并广播 `player_left` |
| 离开 | 立即移出；若为房主则把房主交给最早加入的玩家 |
| 房间无人 | 立即回收；全员断线后 10 分钟回收（每 15 秒扫描一次） |
| 解散 | 广播 `room_closed` 并关闭所有连接 |

所有回收与转移都有日志，便于排查（`docker compose logs api | grep 房间`）。

## 5. 前端

| 页面 | 说明 |
| --- | --- |
| `/game.html?slug=` | 新增「房间」区块：房间列表、人数、状态、加入按钮、创建房间 |
| `/room.html?id=XXXXXX` | 房间页：房间号、复制邀请链接、玩家列表（房主/你/重连中）、聊天、开始按钮、离开 |

`room.js` 的连接策略：

- 进入页面自动连接；连接断开后指数退避重连（1s → 2s → 4s → 8s → 10s 封顶）
- 25 秒一次心跳；页面关闭时主动断开
- 所有渲染使用 `textContent`，聊天内容不会造成 XSS
- 邀请链接格式：`/room.html?id=XXXXXX`，好友打开后若未登录会先跳登录页再回来

## 6. 测试

`scripts/test_rooms.py` 在 api 容器内运行（容器自带 `websockets`）：

```powershell
docker cp scripts\test_rooms.py gp-api:/tmp/test_rooms.py
docker compose exec -T api python /tmp/test_rooms.py
```

覆盖 23 项：创建房间、房间号格式、welcome 快照、加入广播、聊天双向广播、房间隔离、伪造 room_id、人数上限、非房主/房主开始、断线、重连、离开、解散、404、游客被拒绝、关闭码 4401、在线人数统计。当前全部通过。

另外用 `scripts/room_bot.py`（自动找房间、加入、发言）验证了真实浏览器与第二客户端同时在线，并通过截图确认双人房间与聊天正常。

## 7. 已知边界

- 房间不持久化，API 重启后房间全部消失（符合当前规模设定）。
- 聊天只是房间内的临时功能，没有存储到数据库，也不作为游戏内容。
- 限流、房间状态都在单进程内存中，未来如需多实例部署要改造成共享存储。
- 游戏开局、状态同步与结算见 [05-游戏插件与贪吃蛇.md](05-游戏插件与贪吃蛇.md)。
