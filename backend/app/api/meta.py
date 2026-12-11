"""平台元信息接口。

前端启动时读取，用于展示版本、功能开关等；后续游戏列表也会走 /api/games。
"""

from fastapi import APIRouter

from app.config import settings

router = APIRouter(tags=["system"])


@router.get("/meta")
def meta() -> dict:
    return {
        "name": settings.app_name,
        "version": settings.app_version,
        "env": settings.app_env,
        "features": {
            "games": True,  # 阶段三：游戏注册与大厅
            "rooms": False,  # 阶段四接入
            "websocket": False,  # 阶段四接入
        },
    }
