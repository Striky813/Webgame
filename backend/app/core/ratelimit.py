"""极简内存限流器。

单进程部署，用固定窗口计数即可；够挡住手写脚本的暴力尝试。
"""

from __future__ import annotations

import time
from collections import defaultdict, deque


class RateLimiter:
    def __init__(self, limit: int, window_seconds: int) -> None:
        self.limit = limit
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        bucket = self._hits[key]
        while bucket and now - bucket[0] > self.window:
            bucket.popleft()
        if len(bucket) >= self.limit:
            return False
        bucket.append(now)
        return True

    def reset(self, key: str) -> None:
        self._hits.pop(key, None)

    def retry_after(self, key: str) -> int:
        bucket = self._hits.get(key)
        if not bucket:
            return 0
        return max(1, int(self.window - (time.monotonic() - bucket[0])))


# 登录：同一 IP 5 分钟内最多 12 次；注册：同一 IP 1 小时最多 8 个
login_limiter = RateLimiter(limit=12, window_seconds=300)
register_limiter = RateLimiter(limit=8, window_seconds=3600)
