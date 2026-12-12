#!/usr/bin/env bash
set -euo pipefail

# 可选备用脚本：手动更新独立的 Java jar 包（带自动备份、替换、重启和回滚说明）
# 用法：
#   cd deploy/java-jar-optional && ./update-jar.sh /tmp/new-service.jar

if [ $# -lt 1 ]; then
  echo "用法：$0 <新jar包文件的完整路径>"
  exit 1
fi

NEW_JAR="$1"
if [ ! -f "$NEW_JAR" ]; then
  echo "错误：找不到新打包文件 $NEW_JAR"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
JARS_DIR="$SCRIPT_DIR/jars"
BACKUP_DIR="$JARS_DIR/backups"
TARGET_JAR="$JARS_DIR/app.jar"
ENV_FILE="$SCRIPT_DIR/../.env"

mkdir -p "$JARS_DIR" "$BACKUP_DIR"

if [ -f "$TARGET_JAR" ]; then
  STAMP="$(date +%Y%m%d-%H%M%S)"
  BACKUP_PATH="$BACKUP_DIR/app.jar.$STAMP"
  cp -a "$TARGET_JAR" "$BACKUP_PATH"
  echo "[1/4] 已备份旧包到：$BACKUP_PATH"
  # 只保留最近 10 份历史备份，防止 2核2G 服务器磁盘被撑满
  ls -1t "$BACKUP_DIR"/app.jar.* 2>/dev/null | tail -n +11 | xargs -r rm -f
else
  echo "[1/4] 首次放置包文件，无需备份。"
fi

echo "[2/4] 正在安全替换新的 app.jar..."
cp -f "$NEW_JAR" "${TARGET_JAR}.tmp"
mv -f "${TARGET_JAR}.tmp" "$TARGET_JAR"

echo "[3/4] 正在重启容器..."
cd "$SCRIPT_DIR"
if [ -f "$ENV_FILE" ]; then
  docker compose --env-file "$ENV_FILE" -f docker-compose.jar.yml up -d --force-recreate java-app
else
  docker compose -f docker-compose.jar.yml up -d --force-recreate java-app
fi

echo "[4/4] 正在查看最近 30 行启动日志..."
sleep 4
docker logs --tail 30 huali-java-app || true
echo ""
echo "若需回退到上一版本，请将 $BACKUP_DIR 内最新备份覆盖回 $TARGET_JAR 后再次执行 docker compose -f docker-compose.jar.yml restart java-app。"
