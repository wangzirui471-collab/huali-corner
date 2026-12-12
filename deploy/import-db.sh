#!/usr/bin/env bash
set -euo pipefail

# 转角 · 数据库一键导入脚本
# 用法：
#   cd deploy && ./import-db.sh /路径/zhuanjiao-mysql-full.sql
#   或直接传入导出的迁移压缩包：
#   cd deploy && ./import-db.sh /路径/zhuanjiao-db-migration-20261208.zip

if [ $# -lt 1 ]; then
  echo "用法：$0 <zhuanjiao-mysql-full.sql 或 zhuanjiao-db-migration-*.zip 的路径>"
  exit 1
fi

INPUT_FILE="$1"
if [ ! -f "$INPUT_FILE" ]; then
  echo "错误：找不到指定文件 $INPUT_FILE"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

if [ ! -f .env ]; then
  echo "错误：请先复制 .env.example 为 .env 并填好密码！"
  exit 1
fi

set -a
# shellcheck disable=SC1091
. ./.env
set +a

TMP_DIR=""
SQL_FILE="$INPUT_FILE"
cleanup() {
  if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then
    rm -rf "$TMP_DIR"
  fi
}
trap cleanup EXIT

case "$INPUT_FILE" in
  *.zip|*.ZIP)
    TMP_DIR="$(mktemp -d)"
    echo "正在解压迁移压缩包..."
    if command -v unzip >/dev/null 2>&1; then
      unzip -q "$INPUT_FILE" "zhuanjiao-mysql-full.sql" -d "$TMP_DIR"
    elif command -v python3 >/dev/null 2>&1; then
      python3 -m zipfile -e "$INPUT_FILE" "$TMP_DIR"
    else
      echo "错误：系统未安装 unzip 或 python3，请先手动解压出 zhuanjiao-mysql-full.sql 再传入本脚本。"
      exit 1
    fi
    SQL_FILE="$TMP_DIR/zhuanjiao-mysql-full.sql"
    ;;
esac

if [ ! -f "$SQL_FILE" ]; then
  echo "错误：未找到数据库脚本文件 $SQL_FILE"
  exit 1
fi

echo "[1/3] 确认 MySQL 容器处于健康状态..."
docker compose up -d mysql

for i in $(seq 1 30); do
  if docker compose exec -T mysql mysqladmin ping -h 127.0.0.1 -uroot -p"${MYSQL_ROOT_PASSWORD}" --silent >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

echo "[2/3] 正在向数据库 ${MYSQL_DATABASE:-huali_corner} 导入数据（请勿中断）..."
docker compose exec -T mysql mysql --default-character-set=utf8mb4 -uroot -p"${MYSQL_ROOT_PASSWORD}" "${MYSQL_DATABASE:-huali_corner}" < "$SQL_FILE"

echo "[3/3] 正在核对导入后的核心数据表行数..."
docker compose exec -T mysql mysql -uroot -p"${MYSQL_ROOT_PASSWORD}" "${MYSQL_DATABASE:-huali_corner}" -e "
SELECT
  (SELECT COUNT(*) FROM users) AS users,
  (SELECT COUNT(*) FROM products) AS products,
  (SELECT COUNT(*) FROM orders) AS orders,
  (SELECT COUNT(*) FROM uploads) AS uploads,
  (SELECT COUNT(*) FROM posts) AS posts,
  (SELECT COUNT(*) FROM messages) AS messages;
"
echo "数据库导入完成，请启动或重启 app 与 nginx 后登录页面核对数据。"
