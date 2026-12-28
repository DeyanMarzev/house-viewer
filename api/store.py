"""The database and the uploaded files.

An item (link, file or note) belongs to one object (its Revit UniqueId) or to every object of
one Revit type. Deleting moves it to the bin; every change keeps the previous version in history.

A room is a 3D file with its own objects, shown over the house. Uploading it again replaces it.
Replaced and removed rooms are kept as earlier versions, and any of them can be put back.
"""
from __future__ import annotations

import json
import os
import shutil
import sqlite3
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from config import Settings

SCHEMA = [
    """
    CREATE TABLE items (
        id TEXT PRIMARY KEY,
        target_kind TEXT NOT NULL CHECK (target_kind IN ('object', 'type')),
        target_key TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('link', 'file', 'note')),
        title TEXT NOT NULL,
        url TEXT, body TEXT,
        file_name TEXT, mime TEXT, size INTEGER,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL, created_by TEXT NOT NULL,
        updated_at TEXT NOT NULL, updated_by TEXT NOT NULL,
        deleted_at TEXT, deleted_by TEXT
    );
    CREATE INDEX items_target ON items (target_kind, target_key);
    CREATE TABLE history (
        id INTEGER PRIMARY KEY,
        item_id TEXT NOT NULL, at TEXT NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL,
        before TEXT
    );
    CREATE INDEX history_item ON history (item_id);
    """,
    """
    CREATE TABLE rooms (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        objects TEXT NOT NULL,
        file TEXT NOT NULL UNIQUE,
        size INTEGER NOT NULL,
        updated_at TEXT NOT NULL, updated_by TEXT NOT NULL
    );
    """,
    # Room versions that were replaced or removed. The newest has the highest number.
    """
    CREATE TABLE room_versions (
        number INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL,
        name TEXT NOT NULL,
        objects TEXT NOT NULL,
        file TEXT NOT NULL UNIQUE,
        size INTEGER NOT NULL,
        updated_at TEXT NOT NULL, updated_by TEXT NOT NULL
    );
    CREATE INDEX room_versions_room ON room_versions (id);
    """,
]
ROOM = "id, name, objects, file, size, updated_at, updated_by"
EDITABLE = {"title", "url", "body", "target_kind", "target_key"}


class NotFound(Exception): ...
class Conflict(Exception): ...


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Store:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.root = Path(settings.DATA_DIR)
        self.files = self.root / "files"
        self.incoming = self.root / "incoming"
        self.path = self.root / "house.db"
        for d in (self.root, self.files, self.incoming):
            d.mkdir(parents=True, exist_ok=True, mode=0o700)
        # Uploads cut off by a restart or power cut.
        for left in self.incoming.iterdir():
            left.unlink()
        with self.db() as db:
            db.execute("PRAGMA journal_mode = WAL")
            done = db.execute("PRAGMA user_version").fetchone()[0]
        if done > len(SCHEMA):
            raise RuntimeError("This database was made by a newer version of the service")
        for n, script in enumerate(SCHEMA[done:], done + 1):
            with self.db() as db:
                db.executescript(f"BEGIN;{script};PRAGMA user_version = {n};COMMIT;")

    @contextmanager
    def db(self) -> Iterator[sqlite3.Connection]:
        """One connection per call. Everything inside is saved together or not at all."""
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def file(self, item_id: str) -> Path:
        return self.files / item_id

    def space_left(self) -> bool:
        return shutil.disk_usage(self.root).free > self.settings.MIN_FREE_MB * 1024 * 1024

    # ---- Reading --------------------------------------------------------------

    def list(self, deleted: bool = False) -> list[dict[str, Any]]:
        order = "deleted_at DESC" if deleted else "created_at"
        with self.db() as db:
            rows = db.execute(f"SELECT * FROM items WHERE deleted_at IS {'NOT ' if deleted else ''}NULL ORDER BY {order}, rowid")
            return [dict(r) for r in rows]

    def get(self, item_id: str) -> dict[str, Any]:
        with self.db() as db:
            return dict(self._row(db, item_id))

    def history(self, item_id: str) -> list[dict[str, Any]]:
        with self.db() as db:
            rows = db.execute("SELECT at, who, action, before FROM history WHERE item_id = ? ORDER BY id DESC", (item_id,))
            return [{**dict(r), "before": json.loads(r["before"]) if r["before"] else None} for r in rows]

    # ---- Changing -------------------------------------------------------------

    @staticmethod
    def _row(db: sqlite3.Connection, item_id: str) -> sqlite3.Row:
        row = db.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
        if row is None:
            raise NotFound
        return row

    @staticmethod
    def _log(db: sqlite3.Connection, item_id: str, who: str, action: str, before: sqlite3.Row | None) -> None:
        db.execute("INSERT INTO history (item_id, at, who, action, before) VALUES (?, ?, ?, ?, ?)",
                   (item_id, now(), who, action, json.dumps(dict(before)) if before else None))

    def add(self, who: str, upload: Path | None = None, **fields: Any) -> dict[str, Any]:
        item_id = uuid.uuid4().hex
        at = now()
        values = {**fields, "id": item_id, "created_at": at, "created_by": who, "updated_at": at, "updated_by": who}
        # The file goes in place first: a record must never point at a file that isn't there.
        if upload:
            os.replace(upload, self.file(item_id))
        try:
            with self.db() as db:
                db.execute(f"INSERT INTO items ({', '.join(values)}) VALUES ({', '.join('?' * len(values))})", list(values.values()))
                self._log(db, item_id, who, "added", None)
        except BaseException:
            self.file(item_id).unlink(missing_ok=True)
            raise
        return self.get(item_id)

    def change(self, who: str, item_id: str, version: int, fields: dict[str, Any]) -> dict[str, Any]:
        assert set(fields) <= EDITABLE
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            row = self._row(db, item_id)
            if row["deleted_at"]:
                raise NotFound
            if row["version"] != version:
                raise Conflict
            sets = ", ".join(f"{k} = ?" for k in fields)
            db.execute(f"UPDATE items SET {sets}, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ?",
                       [*fields.values(), now(), who, item_id])
            self._log(db, item_id, who, "changed", row)
        return self.get(item_id)

    def bin(self, who: str, item_id: str, deleted: bool) -> dict[str, Any]:
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            row = self._row(db, item_id)
            if bool(row["deleted_at"]) != deleted:
                db.execute("UPDATE items SET deleted_at = ?, deleted_by = ?, version = version + 1 WHERE id = ?",
                           (now() if deleted else None, who if deleted else None, item_id))
                self._log(db, item_id, who, "binned" if deleted else "restored", row)
        return self.get(item_id)

    def purge(self, who: str, item_id: str) -> None:
        """For good, and only from the bin. History keeps who and when, not the content."""
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            if not self._row(db, item_id)["deleted_at"]:
                raise Conflict
            db.execute("DELETE FROM items WHERE id = ?", (item_id,))
            db.execute("UPDATE history SET before = NULL WHERE item_id = ?", (item_id,))
            self._log(db, item_id, who, "deleted", None)
        self.file(item_id).unlink(missing_ok=True)

    # ---- Rooms ----------------------------------------------------------------

    def rooms(self) -> list[dict[str, Any]]:
        with self.db() as db:
            rows = db.execute("SELECT * FROM rooms ORDER BY name, id")
            return [{**dict(r), "objects": json.loads(r["objects"])} for r in rows]

    def earlier_rooms(self) -> list[dict[str, Any]]:
        """Versions that were replaced or removed, newest first."""
        with self.db() as db:
            rows = db.execute(f"SELECT {ROOM} FROM room_versions ORDER BY number DESC")
            return [{**dict(r), "objects": json.loads(r["objects"])} for r in rows]

    def _set_aside(self, db: sqlite3.Connection, room_id: str) -> tuple[bool, list[str]]:
        """Moves the current version to the earlier ones. Says if there was one, and which files are now too old to keep."""
        moved = db.execute(f"INSERT INTO room_versions ({ROOM}) SELECT {ROOM} FROM rooms WHERE id = ?", (room_id,)).rowcount > 0
        db.execute("DELETE FROM rooms WHERE id = ?", (room_id,))
        old = db.execute("SELECT number, file FROM room_versions WHERE id = ? ORDER BY number DESC LIMIT -1 OFFSET ?",
                         (room_id, self.settings.ROOM_VERSIONS)).fetchall()
        db.executemany("DELETE FROM room_versions WHERE number = ?", [(r["number"],) for r in old])
        return moved, [r["file"] for r in old]

    def _forget(self, files: list[str]) -> None:
        """Only after the database is saved: a record must never point at a file that isn't there."""
        for f in files:
            self.file(f).unlink(missing_ok=True)

    def put_room(self, who: str, upload: Path, room_id: str, name: str, objects: list[dict[str, str]], size: int) -> dict[str, Any]:
        """Every upload gets a new file name, so a file never changes once saved."""
        file = uuid.uuid4().hex
        os.replace(upload, self.file(file))
        try:
            with self.db() as db:
                db.execute("BEGIN IMMEDIATE")
                replaced, too_old = self._set_aside(db, room_id)
                db.execute(f"INSERT INTO rooms ({ROOM}) VALUES (?, ?, ?, ?, ?, ?, ?)",
                           (room_id, name, json.dumps(objects), file, size, now(), who))
                self._log(db, room_id, who, "room replaced" if replaced else "room added", None)
        except BaseException:
            self.file(file).unlink(missing_ok=True)
            raise
        self._forget(too_old)
        return next(r for r in self.rooms() if r["id"] == room_id)

    def remove_room(self, who: str, room_id: str) -> None:
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            removed, too_old = self._set_aside(db, room_id)
            if not removed:
                raise NotFound
            self._log(db, room_id, who, "room removed", None)
        self._forget(too_old)

    @staticmethod
    def _take_version(db: sqlite3.Connection, room_id: str, file: str) -> sqlite3.Row:
        row = db.execute(f"SELECT {ROOM} FROM room_versions WHERE id = ? AND file = ?", (room_id, file)).fetchone()
        if row is None:
            raise NotFound
        db.execute("DELETE FROM room_versions WHERE file = ?", (file,))
        return row

    def restore_room(self, who: str, room_id: str, file: str) -> dict[str, Any]:
        """Swaps an earlier version with the current one, so this can be undone the same way."""
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            row = self._take_version(db, room_id, file)
            _, too_old = self._set_aside(db, room_id)
            db.execute(f"INSERT INTO rooms ({ROOM}) VALUES (?, ?, ?, ?, ?, ?, ?)", tuple(row))
            self._log(db, room_id, who, "room put back", None)
        self._forget(too_old)
        return {**dict(row), "objects": json.loads(row["objects"])}

    def purge_room(self, who: str, room_id: str, file: str) -> None:
        """For good, and only an earlier version, never the one being shown."""
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            self._take_version(db, room_id, file)
            self._log(db, room_id, who, "room version deleted", None)
        self._forget([file])
