#!/usr/bin/env sh
# 备份 MySQL 到 backups/ 目录（gzip 压缩），建议配合 crontab 每日执行
# 用法：./scripts/backup.sh
set -eu

cd "$(dirname "$0")/.."

mkdir -p backups
STAMP=$(date +%Y%m%d-%H%M%S)
FILE="backups/mysql-${STAMP}.sql.gz"

echo "正在备份数据库…"
docker compose exec -T mysql sh -c \
    'exec mysqldump --single-transaction --routines --triggers --databases "$MYSQL_DATABASE" -uroot -p"$MYSQL_ROOT_PASSWORD"' \
    | gzip > "$FILE"

echo "备份完成：$FILE ($(du -h "$FILE" | cut -f1))"
