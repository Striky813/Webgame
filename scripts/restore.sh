#!/usr/bin/env sh
# 从备份恢复数据库（会覆盖现有数据，请先确认）
# 用法：./scripts/restore.sh backups/mysql-20260101-120000.sql.gz
set -eu

cd "$(dirname "$0")/.."

FILE=${1:?用法: ./scripts/restore.sh backups/mysql-xxxx.sql.gz}
[ -f "$FILE" ] || { echo "备份文件不存在：$FILE" >&2; exit 1; }

printf '即将用 %s 覆盖当前数据库，输入 yes 继续：' "$FILE"
read -r ANSWER
[ "$ANSWER" = "yes" ] || { echo "已取消"; exit 1; }

gunzip -c "$FILE" | docker compose exec -T mysql sh -c \
    'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD"'

echo "恢复完成，建议重启 API：docker compose restart api"
