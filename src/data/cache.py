from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path

CACHE_DIR = Path(__file__).parent.parent.parent / ".cache"


class FileCache:
    def __init__(self, ttl_seconds: int = 300):
        self.ttl = ttl_seconds
        CACHE_DIR.mkdir(exist_ok=True)

    def _key_path(self, namespace: str, key: str) -> Path:
        h = hashlib.md5(f"{namespace}:{key}".encode()).hexdigest()
        return CACHE_DIR / f"{namespace}_{h}.json"

    def get(self, namespace: str, key: str) -> dict | list | None:
        path = self._key_path(namespace, key)
        if not path.exists():
            return None
        try:
            data = json.loads(path.read_text())
            if time.time() - data["ts"] > self.ttl:
                path.unlink(missing_ok=True)
                return None
            return data["value"]
        except (json.JSONDecodeError, KeyError):
            path.unlink(missing_ok=True)
            return None

    def set(self, namespace: str, key: str, value: dict | list) -> None:
        path = self._key_path(namespace, key)
        path.write_text(json.dumps({"ts": time.time(), "value": value}))

    def clear(self, namespace: str | None = None) -> None:
        for path in CACHE_DIR.glob("*.json"):
            if namespace is None or path.name.startswith(f"{namespace}_"):
                path.unlink(missing_ok=True)
