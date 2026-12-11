"""应用配置：所有配置项统一从环境变量读取（容器内由 docker-compose 注入）。"""

from urllib.parse import quote_plus

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore", case_sensitive=False)

    app_name: str = "多人游戏平台"
    app_env: str = "production"
    app_version: str = "1.0.0"

    # 安全
    secret_key: str
    session_cookie_name: str = "gp_session"
    session_ttl_days: int = 7
    cookie_secure: bool = False

    # 数据库（分开配置，避免密码中的特殊字符破坏连接串）
    db_host: str = "mysql"
    db_port: int = 3306
    db_name: str = "game_platform"
    db_user: str = "game"
    db_password: str = ""

    log_level: str = "info"

    # 房间（内存态）
    room_empty_ttl_seconds: int = 600          # 空房间回收时间：10 分钟
    room_reconnect_grace_seconds: int = 60     # 断线重连宽限：60 秒
    room_max_players_cap: int = 10             # 单房间人数硬上限

    @property
    def database_url(self) -> str:
        user = quote_plus(self.db_user)
        password = quote_plus(self.db_password)
        return (
            f"mysql+pymysql://{user}:{password}@{self.db_host}:{self.db_port}"
            f"/{self.db_name}?charset=utf8mb4"
        )


settings = Settings()  # type: ignore[call-arg]
