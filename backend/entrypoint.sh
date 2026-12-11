#!/bin/sh
# 容器启动入口：等待数据库 -> 执行迁移 -> 启动 API
set -eu

echo "[entrypoint] 等待 MySQL 就绪..."
python - <<'PY'
import sys
import time

import pymysql

from app.config import settings

deadline = time.time() + 120
last_error = None
while time.time() < deadline:
    try:
        conn = pymysql.connect(
            host=settings.db_host,
            port=settings.db_port,
            user=settings.db_user,
            password=settings.db_password,
            database=settings.db_name,
            connect_timeout=3,
        )
        conn.close()
        print("[entrypoint] MySQL 已就绪")
        sys.exit(0)
    except Exception as exc:  # noqa: BLE001 - 启动阶段需要吞掉所有异常并重试
        last_error = exc
        time.sleep(2)

print(f"[entrypoint] 等待 MySQL 超时: {last_error}", file=sys.stderr)
sys.exit(1)
PY

echo "[entrypoint] 执行数据库迁移 alembic upgrade head ..."
alembic upgrade head

echo "[entrypoint] 启动 FastAPI (单 worker，房间状态保存在进程内存中)"
exec uvicorn app.main:app \
    --host 0.0.0.0 \
    --port 8000 \
    --workers 1 \
    --proxy-headers \
    --forwarded-allow-ips='*' \
    --log-level "${LOG_LEVEL:-info}"
