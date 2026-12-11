"""容器健康检查脚本：访问本机 /api/health。"""

import sys
import urllib.request

try:
    with urllib.request.urlopen("http://127.0.0.1:8000/api/health", timeout=3) as resp:
        sys.exit(0 if resp.status == 200 else 1)
except Exception:  # noqa: BLE001 - 任何异常都视为不健康
    sys.exit(1)
