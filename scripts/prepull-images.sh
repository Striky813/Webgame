#!/usr/bin/env sh
# 国内服务器拉不到 Docker Hub 时，用镜像站补齐基础镜像并打上标准标签
# 用法：./scripts/prepull-images.sh [镜像站地址]
#   例：./scripts/prepull-images.sh docker.1ms.run
set -eu

MIRROR=${1:-docker.m.daocloud.io}
IMAGES="python:3.12-slim mysql:8.4 nginx:1.27-alpine"

for IMAGE in $IMAGES; do
    echo "==== 拉取 ${MIRROR}/library/${IMAGE} ===="
    if docker pull "${MIRROR}/library/${IMAGE}"; then
        docker tag "${MIRROR}/library/${IMAGE}" "${IMAGE}"
        echo "==== 已打标签 ${IMAGE} ===="
    else
        echo "拉取失败：${MIRROR}/library/${IMAGE}" >&2
        echo "换一个镜像站重试，例如：./scripts/prepull-images.sh docker.1ms.run" >&2
        exit 1
    fi
done

echo "基础镜像已就绪，可以执行：docker compose build"
