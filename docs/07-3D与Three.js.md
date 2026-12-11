# 阶段七：Three.js 3D 与《光球竞技场》

## 1. Three.js 本地化

3D 游戏不能依赖 CDN（内网、离线部署都会挂），所以把 three.js 放进了仓库：

```
frontend/vendor/three/
├── three.module.js          # three r170 核心（约 1.3MB）
├── GLTFLoader.js            # GLB/GLTF 加载器
└── BufferGeometryUtils.js   # GLTFLoader 的依赖
```

获取/更新方式（需要联网的机器）：

```bash
python scripts/fetch_three.py
```

脚本会从 npmmirror 下载 three 的 npm 包，抽出三个文件，并把 `from 'three'` 改写成相对路径
`from './three.module.js'`，浏览器可以直接 `import`。

> 换版本只需改 `scripts/fetch_three.py` 里的 `THREE_VERSION` 后重新执行。

## 2. 模型从哪来

仓库里的模型是脚本生成的，不依赖任何外部素材：

```bash
python scripts/generate_player_glb.py
# 输出 frontend/games/orb_arena/assets/models/player.glb（约 8KB）
```

模型是一个低多边形小人，根节点 `Player`，子节点：

| 节点 | 用途 |
| --- | --- |
| `Body` | 躯干，客户端会把它染成玩家颜色 |
| `Head` | 头部 |
| `ArmL` / `ArmR` | 手臂（枢轴在肩膀） |
| `LegL` / `LegR` | 腿（枢轴在髋部） |

四肢的枢轴在关节处，所以客户端可以直接旋转节点做走路摆动，不需要骨骼动画。

**换成自己的模型**：把 `.glb` 放到 `frontend/games/<slug>/assets/models/`，改游戏模块里的
`MODEL_URL` 即可。节点的命名不影响加载，只是走路动画就没了（可以按模型自带动画改成
`AnimationMixer`）。

## 3. 游戏规则（光球竞技场）

- 32×32 的场地，60 秒一局
- WASD / 方向键移动（手机端是左下角虚拟摇杆）
- 服务器按 20Hz（50ms）推进位置，速度 4.6 单位/秒，位置钳制在场地内
- 按移动距离排名，60 秒后结算

这个游戏的主要目的不是玩法，而是验证 3D 链路：模型加载、相机跟随、20Hz 位置同步、
客户端插值、以及「延迟到底有多少」。

## 4. 网络与渲染设计

| 项目 | 做法 |
| --- | --- |
| 同步频率 | 服务器 20Hz，每帧广播所有玩家的 `x / z / yaw / moving / distance` |
| 客户端插值 | 收到新状态后，在 50ms 内从上一位置平滑插值到新位置，60fps 渲染 |
| 相机 | 第三人称，跟随自己的角色（位置做 lerp 平滑） |
| 走路动画 | 按 `moving` 与时间驱动四肢旋转 |
| 延迟显示 | 客户端每 2 秒发 `{type:"ping", t}`，服务器回 `game_event: pong`，HUD 显示 RTT 并分色（<80ms 绿 / <160ms 黄 / 更慢红） |
| 带宽 | permessage-deflate 生效，位置帧很小；8 人同场也不会占满 1Mbps |

**为什么不直接把坐标放客户端算？** 位置、距离、胜负都由服务器决定，客户端只负责渲染和输入。
这样改客户端也刷不了距离，和贪吃蛇的判定思路一致。

## 5. 添加自己的 3D 资源

```
frontend/games/<slug>/assets/
├── models/       # .glb / .gltf（推荐 GLB，单文件）
├── textures/     # png / jpg / ktx2
├── audio/        # mp3 / ogg
├── maps/         # 地图数据（json 或 glb）
└── effects/      # 粒子贴图
```

Nginx 已为常见 3D 资源后缀配置了 7 天缓存（`.glb .gltf .bin .obj .fbx .hdr .ktx2`），
`.js/.css` 则是每次校验，避免改代码后浏览器用旧文件。

加载示例：

```js
import { GLTFLoader } from "/vendor/three/GLTFLoader.js";

new GLTFLoader().load("/games/my_game/assets/models/robot.glb", (gltf) => {
  scene.add(gltf.scene);
});
```

## 6. 测试

```bash
docker cp scripts/test_orb.py gp-api:/tmp/test_orb.py
docker compose exec -T api python /tmp/test_orb.py
```

覆盖：建房、开局、状态含位置、tick_ms=50、移动生效、朝向、距离累计、停止后位置不变、
ping 回包、断线通知，共 10 项。

浏览器端验证：页面里出现 1 个 WebGL canvas、两个人形模型、HUD 延迟显示、桌面与 390px 移动端都正常。

## 7. 性能提醒

- 每个玩家是一组 6 个网格（约 7KB 顶点数据），8 人同场很轻
- 没有开启阴影贴图，只用了一个圆形投影贴地，低配手机也能跑
- 如果以后加特效（粒子、后处理），注意在 `unmount()` 里释放几何体、材质和渲染器
