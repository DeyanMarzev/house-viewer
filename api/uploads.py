"""Receiving a file safely."""
from __future__ import annotations

import os
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import HTTPException, Request
from starlette.concurrency import run_in_threadpool

from store import Store


def first_bytes(path: Path) -> bytes:
    with open(path, "rb") as f:
        return f.read(16)


@asynccontextmanager
async def incoming(request: Request, db: Store, limit_mb: int) -> AsyncIterator[tuple[Path, int]]:
    """The request body as a temporary file, gone afterwards unless it was moved into place.

    Read in pieces, so a big one can't fill the memory.
    """
    limit = limit_mb * 1024 * 1024
    too_big = HTTPException(413, f"That file is over {limit_mb} MB")
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > limit:
        raise too_big
    if not db.space_left():
        raise HTTPException(507, "The Pi is nearly out of space, so nothing was saved")
    tmp = db.incoming / uuid.uuid4().hex
    size = 0
    try:
        with open(tmp, "xb") as f:
            async for chunk in request.stream():
                size += len(chunk)
                if size > limit:
                    raise too_big
                await run_in_threadpool(f.write, chunk)
            f.flush()
            await run_in_threadpool(os.fsync, f.fileno())
        yield tmp, size
    finally:
        tmp.unlink(missing_ok=True)
