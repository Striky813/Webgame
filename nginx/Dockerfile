FROM nginx:1.27-alpine

# 可选：国内服务器 apk 拉不到 Alpine 源时，构建时指定镜像站
#   docker compose build --build-arg APK_MIRROR=mirrors.aliyun.com nginx
ARG APK_MIRROR=""
RUN if [ -n "$APK_MIRROR" ]; then \
        sed -i "s|dl-cdn.alpinelinux.org|$APK_MIRROR|g" /etc/apk/repositories; \
    fi

# 时区数据，让 Nginx 访问日志使用本地时间
RUN apk add --no-cache tzdata
ENV TZ=Asia/Shanghai

# 移除默认站点配置，使用平台自己的配置
RUN rm -f /etc/nginx/conf.d/default.conf
COPY nginx/default.conf /etc/nginx/conf.d/default.conf

# 前端静态文件（后续新增游戏时，只需把游戏前端放入 frontend/games/ 并重新构建本镜像）
COPY frontend /usr/share/nginx/html

EXPOSE 80
