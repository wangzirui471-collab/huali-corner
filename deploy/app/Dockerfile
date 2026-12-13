# 转角 · 校园二手好物集 后端轻量化运行镜像
FROM python:3.12-slim

ARG PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TZ=Asia/Shanghai

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends default-mysql-client \
    && rm -rf /var/lib/apt/lists/*

# cryptography 为 pymysql 连接 MySQL 8.0 默认加密认证插件所必需
RUN pip install --no-cache-dir -i "${PIP_INDEX_URL}" \
    Pillow==12.3.0 \
    pymysql==1.2.3 \
    cryptography

EXPOSE 8081

# 确保 MySQL 模式下图片与备份目录存在，随后以代理信任模式启动主服务
CMD ["sh", "-c", "mkdir -p /app/var-trial/uploads /app/var-trial/backups && exec python \"Backend mission/server.py\" --trial --host 0.0.0.0 --port 8081 --trust-proxy --web \"/app/web 7M/dist\""]
