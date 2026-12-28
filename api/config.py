from __future__ import annotations

import json
from typing import Annotated, Any

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    ACCESS_TEAM_URL: str = ""
    HOUSE_AUD: str = ""
    API_AUD: str = ""
    WORKER_CLIENT_ID: str = ""
    # Emails separated by commas (a JSON list works too).
    ADMINS: Annotated[list[str], NoDecode] = []
    EDITORS: Annotated[list[str], NoDecode] = []
    # Development only. Set this to an email to skip sign-in on your own computer.
    DEV_USER: str = ""

    # The database and uploaded files. On the Pi: a folder on the SSD.
    DATA_DIR: str = "/data/house-viewer"
    MAX_FILE_MB: int = 25
    # A scanned room. Cloudflare refuses anything over 100 MB.
    MAX_ROOM_MB: int = 90
    # How many earlier versions of each room to keep.
    ROOM_VERSIONS: int = Field(default=5, ge=1)
    # Uploads stop while the disk has less than this free, so the Pi's other apps keep working.
    MIN_FREE_MB: int = 1024

    # Weekly backups (backup.py). Empty = off.
    BACKUP_DIR: str = ""
    # How many copies to keep. One is only made when something has changed.
    BACKUP_KEEP: int = Field(default=12, ge=1)

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    @field_validator("ADMINS", "EDITORS", mode="before")
    @classmethod
    def split(cls, value: Any) -> Any:
        if not isinstance(value, str):
            return value
        return json.loads(value) if value.strip().startswith("[") else [e for e in value.split(",") if e.strip()]

    @model_validator(mode="after")
    def complete(self) -> "Settings":
        """Refuse to start half-configured: a missing setting must never mean "let everyone in"."""
        if not self.DEV_USER:
            needed = ("ACCESS_TEAM_URL", "HOUSE_AUD", "API_AUD", "WORKER_CLIENT_ID")
            missing = [n for n in needed if not getattr(self, n).strip()]
            if missing:
                raise ValueError(f"Missing in .env: {', '.join(missing)}")
            if not self.ACCESS_TEAM_URL.startswith("https://"):
                raise ValueError("ACCESS_TEAM_URL must start with https://")
            if self.HOUSE_AUD == self.API_AUD:
                raise ValueError("HOUSE_AUD and API_AUD must be two different Access applications")
        self.ACCESS_TEAM_URL = self.ACCESS_TEAM_URL.rstrip("/")
        self.ADMINS = [e.strip().lower() for e in self.ADMINS]
        self.EDITORS = [e.strip().lower() for e in self.EDITORS]
        return self
