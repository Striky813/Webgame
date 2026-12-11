"""ORM 模型包：导入所有模型，保证 Base.metadata 完整（Alembic 需要）。

后续阶段会在这里继续补充：游戏记录、用户统计等模型。
"""

from app.models.game import Game
from app.models.session import UserSession
from app.models.user import User

__all__ = ["Game", "User", "UserSession"]
