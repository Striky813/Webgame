"""ORM 模型包：导入所有模型，保证 Base.metadata 完整（Alembic 需要）。"""

from app.models.game import Game
from app.models.records import GameResult, UserStats
from app.models.session import UserSession
from app.models.user import User

__all__ = ["Game", "GameResult", "User", "UserSession", "UserStats"]
