# 多人游戏平台

> 分阶段开发中。当前完成 **第一阶段：基础环境骨架**，可通过 Docker 一键启动，尚未包含游戏功能。

## 当前已实现

- Docker Compose 三容器：Nginx / FastAPI (Python 3.12) / MySQL 8.4 LTS
- Nginx 统一入口：静态文件、`/api/` 反向代理、`/ws` WebSocket 代理、静态资源缓存、gzip
- Alembic 数据库迁移（`users`、`user_sessions`、`games`）
- 健康检查：`/api/health`、`/api/health/db`、`/api/ping`
- **游戏注册系统**：启动时扫描 `backend/games/*/game.json`，校验后注册并同步到 MySQL，坏配置只跳过不崩溃
- **游戏大厅**：卡片列表、封面、类型/人数/状态、骨架屏、空态与错误重试，桌面端与移动端适配
- **游戏详情页**：按 slug 展示封面、简介、版本、标签（暂为开发中状态）
- **用户系统**：注册 / 登录 / 退出、Argon2id 密码哈希、HttpOnly + SameSite 会话 Cookie、游客只读浏览、昵称与预设头像、修改密码、登录限流、CSRF 校验
- **房间系统**：创建 / 加入 / 离开 / 解散、6 位房间号、人数上限、房主与转让、断线重连（60 秒宽限）、空房 10 分钟回收、房间列表与邀请链接
- **WebSocket 实时通信**：连接绑定房间（无法伪造房间号跨房广播）、玩家进出/断线广播、房间内聊天与限流、心跳与自动重连
- **游戏插件机制**：`backend/games/<slug>/plugin.py` 提供生命周期接口，每房间独立状态，异常隔离；前端模块 `mount / onMessage / unmount`
- **示例游戏《贪吃蛇大作战》**：服务器权威判定（移动、碰撞、计分、胜负）、120 秒对局、实时状态同步、结算与再来一局
- **3D 示例《光球竞技场》**：Three.js（本地内置，不依赖 CDN）、GLTF 模型加载、20Hz 位置同步 + 客户端插值、第三人称相机、内置延迟显示
- **战绩系统**：对局结束写入 MySQL（胜负、得分、时长），个人页展示对局数/胜场/总分/时长与最近对局
- 登录页 / 注册页 / 个人资料页 / 房间页，顶栏随登录状态切换，游戏详情页可管理房间
- MySQL 使用 Docker Volume 持久化，重启后数据保留

## 快速启动

```powershell
cd game-platform
Copy-Item .env.example .env
# 编辑 .env，必填 SECRET_KEY / MYSQL_ROOT_PASSWORD / MYSQL_PASSWORD
docker compose up -d --build
docker compose ps
```

- 访问平台：<http://localhost:8080/>
- API 文档：<http://localhost:8080/api/docs>
- 游戏注册说明见 [docs/02-游戏注册与大厅.md](docs/02-游戏注册与大厅.md)

> 端口默认 **8080**（Windows 上 80 常被 Hyper-V 保留）。需要换端口请改 `.env` 的 `HTTP_PORT`。
> 国内网络构建失败的解决办法见 [docs/01-基础部署与排错.md](docs/01-基础部署与排错.md)。

## 部署到服务器

完整步骤（含 Docker 安装、镜像加速、HTTPS、备份）见
[docs/06-服务器部署与更新.md](docs/06-服务器部署与更新.md)，最短流程：

```bash
# 服务器上
git clone <你的仓库地址> game-platform && cd game-platform
cp .env.example .env          # 生成并填写 SECRET_KEY / 数据库密码，HTTP_PORT 可改 80
docker compose up -d --build
# 国内拉不到 Docker Hub 时：./scripts/prepull-images.sh
```

以后更新只需要：

```bash
./scripts/deploy.sh     # = git pull + 重新构建 + 启动 + 健康检查
```

数据保存在 Docker Volume，更新与重启都不会丢；数据库迁移随 API 启动自动执行。

## 常用脚本

| 脚本 | 用途 |
| --- | --- |
| `scripts/deploy.sh` | 服务器一键更新（git pull + 重建 + 健康检查） |
| `scripts/backup.sh` | 备份 MySQL 到 `backups/` |
| `scripts/restore.sh` | 从备份恢复数据库 |
| `scripts/prepull-images.sh` | 国内环境通过镜像站补齐基础镜像 |
| `scripts/fetch_three.py` | 下载并本地化 Three.js（`frontend/vendor/three/`） |
| `scripts/generate_player_glb.py` | 生成 3D 小人的 GLB 模型 |
| `scripts/test_auth.py` / `test_rooms.py` / `test_snake.py` / `test_orb.py` / `test_records.py` | 接口与游戏回归测试 |

## 测试

| 脚本 | 覆盖 | 用例数 |
| --- | --- | --- |
| `test_auth.py` | 注册、登录、Cookie、资料、改密、限流、CSRF | 27 |
| `test_rooms.py` | 房间生命周期、广播、隔离、断线重连、开局 | 24 |
| `test_snake.py` | 贪吃蛇开局、输入、碰撞、结算、再来一局 | 15 |
| `test_orb.py` | 3D 位置同步、朝向、距离、ping | 10 |
| `test_records.py` | 战绩写入、统计、历史 | 10 |

运行方式见各脚本顶部注释（`test_auth.py` 在宿主机跑，其余在 api 容器内跑）。

## 目录结构

```
game-platform/
├── docker-compose.yml      # 三容器编排
├── .env.example            # 环境变量模板（复制为 .env）
├── backend/                # FastAPI 后端
│   ├── app/
│   │   ├── main.py         # 应用入口（挂载路由、启动时注册游戏）
│   │   ├── config.py       # 配置（统一从环境变量读取）
│   │   ├── db.py           # 数据库引擎与会话
│   │   ├── deps.py         # 依赖：当前用户、客户端 IP
│   │   ├── api/            # 接口：health / meta / games / auth / users
│   │   ├── core/           # 密码、会话、限流
│   │   ├── games/          # 游戏注册表（扫描 + 校验 + 同步数据库）
│   │   ├── rooms/          # 房间管理器、房间模型、WebSocket 网关
│   │   ├── schemas/        # 请求/响应模型
│   │   └── models/         # ORM 模型：user / session / game
│   ├── games/              # 游戏目录，每款游戏一个子文件夹
│   │   ├── snake_arena/    # game.json + plugin.py（2D，服务器权威）
│   │   └── orb_arena/      # game.json + plugin.py（3D，位置同步）
│   ├── frontend/games/     # 各游戏前端模块（snake_arena / orb_arena）
│   ├── alembic/            # 数据库迁移
│   ├── entrypoint.sh       # 等库 -> 迁移 -> 启动
│   └── Dockerfile
├── frontend/               # 原生 HTML/CSS/JS 前端
│   ├── index.html          # 游戏大厅
│   ├── game.html           # 游戏详情
│   ├── login.html          # 登录
│   ├── register.html       # 注册
│   ├── profile.html        # 个人资料
│   ├── room.html           # 房间（玩家列表 + 聊天 + 邀请链接）
│   ├── assets/             # 全站样式、脚本、占位图
│   ├── vendor/three/       # Three.js 本地副本（不依赖 CDN）
│   └── games/<slug>/       # 各游戏自己的素材与前端模块
├── nginx/                  # Nginx 配置与镜像
├── docs/                   # 部署、排错、新增游戏、用户系统文档
└── scripts/                # 开发辅助脚本（截图、接口测试）
```

## 常用命令

```powershell
docker compose ps                 # 查看状态
docker compose logs -f api        # 查看 API 日志
docker compose restart            # 重启全部
docker compose down               # 停止并删除容器（保留数据）
docker compose down -v            # 连同数据库数据一起删除（谨慎）
```

## 后续阶段

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| 1 | Docker / Nginx / FastAPI / MySQL 基础环境 | ✅ 已完成 |
| 2 | 游戏注册系统与游戏大厅（列表 + 详情） | ✅ 已完成 |
| 3 | 用户系统：注册、登录、退出、游客、资料 | ✅ 已完成 |
| 4 | 房间系统与 WebSocket 实时通信 | ✅ 已完成 |
| 5 | 游戏插件注册、加载、生命周期 | ✅ 已完成 |
| 6 | 2D 示例游戏（贪吃蛇，服务器权威） | ✅ 已完成 |
| 7 | Three.js 3D 支持与 3D 示例游戏 | ✅ 已完成 |
| 8 | 战绩入库、安全加固、完整测试与文档 | ✅ 已完成 |

详细说明见 `docs/`：基础部署与排错、游戏注册与大厅、用户系统、房间与 WebSocket、游戏插件与贪吃蛇、服务器部署与更新、3D 与 Three.js、安全与维护。
