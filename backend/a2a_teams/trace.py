"""Trace emitter. Every process pushes events to the relay, which fans them out
to the UI over SSE and records them for deterministic replay.

Delivery is fire-and-forget through one ordered queue per process, so a slow
or missing relay never blocks agent work.
"""

from __future__ import annotations

import asyncio
import contextlib
import time
from typing import Any

import httpx

from .config import RELAY_URL

_queue: asyncio.Queue[dict[str, Any]] | None = None
_worker: asyncio.Task | None = None


async def _drain() -> None:
    assert _queue is not None
    async with httpx.AsyncClient(timeout=2.0) as client:
        while True:
            event = await _queue.get()
            with contextlib.suppress(Exception):
                await client.post(f"{RELAY_URL}/events", json=event)


def emit(type_: str, run: str | None, **fields: Any) -> None:
    """Queue a trace event. Safe to call from any coroutine."""
    global _queue, _worker
    if _queue is None:
        _queue = asyncio.Queue()
    if _worker is None or _worker.done():
        _worker = asyncio.get_running_loop().create_task(_drain())
    _queue.put_nowait({"type": type_, "run": run, "ts": int(time.time() * 1000), **fields})


async def flush(timeout: float = 2.0) -> None:
    """Wait until queued events are sent (used before a process exits)."""
    deadline = time.monotonic() + timeout
    while _queue is not None and not _queue.empty() and time.monotonic() < deadline:
        await asyncio.sleep(0.05)
