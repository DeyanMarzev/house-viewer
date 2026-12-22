"""Who is calling. Two signed Cloudflare tokens are checked on every request:

1. Cf-Access-Jwt-Assertion: the request came through the website (its service token).
2. X-House-User: the person's own sign-in to the website, passed on by the website.

Cloudflare already checks both. Checking again here means a mistake in its settings,
or someone reaching this service directly, still gets nothing.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Literal, Protocol

import jwt
from fastapi import Depends, HTTPException, Request

from config import Settings

log = logging.getLogger("house.auth")
Role = Literal["viewer", "editor", "admin"]
RANK: dict[str, int] = {"viewer": 0, "editor": 1, "admin": 2}


@dataclass(frozen=True)
class User:
    email: str
    role: Role


class KeySource(Protocol):
    def get_signing_key_from_jwt(self, token: str) -> Any: ...


class AccessVerifier:
    def __init__(self, settings: Settings, keys: KeySource | None = None):
        self.s = settings
        self.keys = keys
        if keys is None and not settings.DEV_USER:
            self.keys = jwt.PyJWKClient(f"{settings.ACCESS_TEAM_URL}/cdn-cgi/access/certs", timeout=5)
        if settings.DEV_USER:
            log.warning("DEV_USER is set: sign-in checks are OFF (development only)")

    def _claims(self, token: str | None, audience: str) -> dict[str, Any]:
        if not token:
            raise HTTPException(401, "Sign-in required")
        try:
            key = self.keys.get_signing_key_from_jwt(token).key
            return jwt.decode(
                token, key, algorithms=["RS256"], audience=audience, issuer=self.s.ACCESS_TEAM_URL,
                leeway=30, options={"require": ["exp", "iat", "iss", "aud"]},
            )
        except jwt.PyJWKClientConnectionError:
            log.error("could not load Cloudflare's signing keys")
            raise HTTPException(503, "Sign-in can't be checked right now") from None
        except jwt.PyJWTError as e:
            # The reason, never the token.
            log.warning("rejected a sign-in token: %s", type(e).__name__)
            raise HTTPException(401, "Sign-in required") from None

    def role(self, email: str) -> Role:
        if email in self.s.ADMINS:
            return "admin"
        return "editor" if email in self.s.EDITORS else "viewer"

    def user(self, request: Request) -> User:
        if self.s.DEV_USER:
            email = self.s.DEV_USER.lower()
            return User(email, self.role(email))
        site = self._claims(request.headers.get("cf-access-jwt-assertion"), self.s.API_AUD)
        if site.get("common_name") != self.s.WORKER_CLIENT_ID:
            log.warning("rejected a caller that is not the website")
            raise HTTPException(403, "Not allowed")
        person = self._claims(request.headers.get("x-house-user"), self.s.HOUSE_AUD)
        email = person.get("email")
        if not isinstance(email, str) or not email.strip():
            raise HTTPException(403, "Only for people signed in")
        email = email.strip().lower()
        return User(email, self.role(email))


def current_user(request: Request) -> User:
    return request.app.state.access.user(request)


def require(role: Role):
    """Use on every route that changes something: Depends(require("editor"))."""

    def check(user: User = Depends(current_user)) -> User:
        if RANK[user.role] < RANK[role]:
            raise HTTPException(403, "Your account can look but not change this" if user.role == "viewer" else "Only for admins")
        return user

    return check
