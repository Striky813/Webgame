#!/usr/bin/env sh
# 服务器上一键更新：拉代码 -> 重新构建 -> 启动 -> 健康检查
# 用法：./scripts/deploy.sh
set -eu

cd "$(dirname "$0")/.."

echo "[1/3] 拉取最新代码…"
git pull --ff-only

echo "[2/3] 重新构建并启动（数据库迁移会在 API 启动时自动执行）…"
docker compose up -d --build

PORT=$(grep -E '^HTTP_PORT=' .env 2>/dev/null | tail -1 | cut -d= -f2 | tr -d '\r' || true)
PORT=${PORT:-80}

if ! command -v curl >/dev/null 2>&1; then
    echo "未安装 curl，跳过健康检查。服务地址：http://127.0.0.1:${PORT}/"
    docker compose ps
    exit 0
fi

echo "[3/3] 等待服务就绪…"
i=0
while [ $i -lt 30 ]; do
    if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
        echo "服务已就绪：http://127.0.0.1:${PORT}/"
        docker compose ps
        exit 0
    fi
    i=$((i + 1))
    sleep 2
done

echo "健康检查未通过，请查看日志：docker compose logs --tail 100 api" >&2
docker compose ps
exit 1
