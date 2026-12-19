"""A small in-memory limit on how often one address can call an endpoint. The API runs as one process."""

import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request, status


def client_ip(request: Request) -> str:
    # CloudFront appends the address it saw, so only the last entry can be trusted.
    forwarded = request.headers.get("x-forwarded-for", "")
    return forwarded.split(",")[-1].strip() or (request.client.host if request.client else "unknown")


class RateLimit:
    def __init__(self, times: int, seconds: int):
        self.times, self.seconds = times, seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def __call__(self, request: Request) -> None:
        now = time.monotonic()
        with self._lock:
            for key in [k for k, h in self._hits.items() if h[-1] <= now - self.seconds]:
                del self._hits[key]
            hits = self._hits[client_ip(request)]
            while hits and hits[0] <= now - self.seconds:
                hits.popleft()
            if len(hits) >= self.times:
                raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts. Try again in an hour.")
            hits.append(now)
