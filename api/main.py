"""House viewer service. On the Pi it runs in Docker; only the tunnel's network reaches it.

Run: uvicorn main:create_app --factory --host 127.0.0.1 --port 8001
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, FastAPI

import items
import rooms
from auth import AccessVerifier, KeySource, User, current_user
from config import Settings
from store import Store


def create_app(settings: Settings | None = None, keys: KeySource | None = None) -> FastAPI:
    # No API docs pages: they would describe the service to anyone who reached it.
    app = FastAPI(title="House", docs_url=None, redoc_url=None, openapi_url=None)
    settings = settings or Settings()
    app.state.access = AccessVerifier(settings, keys)
    app.state.store = Store(settings)

    @app.get("/api/health")
    def health() -> dict[str, bool]:
        """The one route without sign-in. Must never return data."""
        return {"ok": True}

    # Everything else goes on this router, so a new route can't forget the check.
    private = APIRouter(prefix="/api", dependencies=[Depends(current_user)])

    @private.get("/me")
    def me(user: User = Depends(current_user)) -> dict[str, str]:
        return {"email": user.email, "role": user.role}

    private.include_router(items.router)
    private.include_router(rooms.router)
    app.include_router(private)

    @app.middleware("http")
    async def headers(request, call_next):
        response = await call_next(request)
        response.headers.setdefault("Cache-Control", "no-store")
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    return app
