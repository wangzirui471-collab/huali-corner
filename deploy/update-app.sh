#!/usr/bin/env bash
set -euo pipefail

# 转角 · 校园二手好物集 阿里云服务器一键实时更新脚本
# 用法：
#   cd deploy && ./update-app.sh               # 拉代码并重启后端与网页服务
#   cd deploy && ./update-app.sh --build-web   # 拉代码 + 自动编译最新前端后再重启

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BUILD_WEB=0

for arg in "$@"; do
  case "$arg" in
    --build-web) BUILD_WEB=1 ;;
  esac
done

echo "[1/4] 正在进入项目目录并拉取远程最新代码..."
cd "$ROOT_DIR"
if [ -d .git ]; then
  git pull --ff-only
else
  echo "提示：未检测到 Git 目录，跳过拉取步骤。"
fi

if [ "$BUILD_WEB" -eq 1 ] || [ ! -f "$ROOT_DIR/web 7M/dist/index.html" ]; then
  echo "[2/4] 正在生成最新前端页面产物 (web 7M/dist)..."
  if command -v npm >/dev/null 2>&1; then
    cd "$ROOT_DIR/web 7M"
    [ -d node_modules ] || npm install --no-audit --no-fund
    npm run build
  else
    echo "宿主机未安装 Node，正在使用临时打包容器生成前端文件..."
    cd "$SCRIPT_DIR"
    docker compose --profile build run --rm web-builder
  fi
else
  echo "[2/4] 前端产物已存在且未指定 --build-web，跳过前端重新打包。"
fi

echo "[3/4] 正在重启后端服务与网页代理（不中断数据库和缓存）..."
cd "$SCRIPT_DIR"
docker compose up -d --no-deps app nginx

echo "[4/4] 正在检查本地服务健康状况..."
sleep 3
docker compose ps
if command -v curl >/dev/null 2>&1; then
  HTTP_PORT_VAL=$(grep -E '^HTTP_PORT=' "$SCRIPT_DIR/.env" 2>/dev/null | cut -d= -f2 || true)
  HTTP_PORT_VAL=${HTTP_PORT_VAL:-80}
  curl -fsS "http://127.0.0.1:${HTTP_PORT_VAL}/api/health" && echo ""
fi
echo "更新完成。"
