"""把 three.js 运行时下载到 frontend/vendor/three（离线可用，不依赖 CDN）。

在容器里执行（宿主机网络受限时也能跑）：
    docker run --rm -v "<项目绝对路径>:/work" python:3.12-slim python /work/scripts/fetch_three.py
"""

from __future__ import annotations

import io
import pathlib
import re
import tarfile
import urllib.request

THREE_VERSION = "0.170.0"
REGISTRY = "https://registry.npmmirror.com"

PROJECT = pathlib.Path("/work")
OUT_DIR = PROJECT / "frontend" / "vendor" / "three"

# 需要的文件：核心 + GLTFLoader + 它依赖的 BufferGeometryUtils
FILES = {
    "package/build/three.module.js": "three.module.js",
    "package/examples/jsm/loaders/GLTFLoader.js": "GLTFLoader.js",
    "package/examples/jsm/utils/BufferGeometryUtils.js": "BufferGeometryUtils.js",
}


def rewrite_imports(name: str, source: str) -> str:
    """把打包器的裸导入改成同目录相对导入，浏览器才能直接加载。"""
    source = re.sub(r"from\s+'three'", "from './three.module.js'", source)
    source = re.sub(r'from\s+"three"', 'from "./three.module.js"', source)
    source = source.replace("from '../utils/BufferGeometryUtils.js'", "from './BufferGeometryUtils.js'")
    source = source.replace('from "../utils/BufferGeometryUtils.js"', 'from "./BufferGeometryUtils.js"')
    if "three.module.js" not in source and name != "three.module.js":
        raise RuntimeError(f"{name} 里没有找到 three 的导入，版本可能变了")
    return source


def main() -> None:
    url = f"{REGISTRY}/three/-/three-{THREE_VERSION}.tgz"
    print(f"下载 {url}")
    with urllib.request.urlopen(url, timeout=120) as resp:
        archive = resp.read()
    print(f"压缩包 {len(archive) / 1024:.0f} KB")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tar:
        for member_name, out_name in FILES.items():
            handle = tar.extractfile(member_name)
            if handle is None:
                raise RuntimeError(f"压缩包里没有 {member_name}")
            source = handle.read().decode("utf-8")
            source = rewrite_imports(out_name, source)
            (OUT_DIR / out_name).write_text(source, encoding="utf-8")
            print(f"写入 vendor/three/{out_name}")

    print("完成：three.js 已本地化，无需联网即可加载 3D 模型")


if __name__ == "__main__":
    main()
