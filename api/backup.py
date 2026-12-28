"""Weekly backup, run by scripts/backup.sh. Saves nothing new if nothing has changed.

BACKUP_DIR/db/house-<date>.db   complete, checked databases, one for each week with changes
BACKUP_DIR/files/               every uploaded file and room (they never change once saved)

To restore: stop the service, copy a database to DATA_DIR/house.db (delete house.db-wal and
house.db-shm if they are there), copy files/ to DATA_DIR/files, start the service.
"""
from __future__ import annotations

import os
import shutil
import sqlite3
import sys
from contextlib import closing
from datetime import date
from itertools import zip_longest
from pathlib import Path

from config import Settings


def mentioned(db: sqlite3.Connection) -> dict[str, int]:
    """Every file a database needs, with its size. Older copies don't have every table."""
    found = dict(db.execute("SELECT id, size FROM items WHERE kind = 'file'").fetchall())
    for table in ("rooms", "room_versions"):
        if db.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (table,)).fetchone():
            found |= dict(db.execute(f"SELECT file, size FROM {table}").fetchall())
    return found


def same(a: Path, b: Path) -> bool:
    """Whether two databases hold the same data. A damaged one never counts as the same."""
    try:
        with closing(sqlite3.connect(a)) as x, closing(sqlite3.connect(b)) as y:
            if x.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                return False
            return all(p == q for p, q in zip_longest(x.iterdump(), y.iterdump()))
    except sqlite3.DatabaseError:
        return False


def run(s: Settings, today: date | None = None) -> Path | None:
    """The new database copy, or None if the newest one is already up to date."""
    today = today or date.today()
    if not s.BACKUP_DIR:
        raise RuntimeError("BACKUP_DIR is not set")
    source = Path(s.DATA_DIR)
    if not (source / "house.db").is_file():
        raise RuntimeError("There is no database to back up")
    root = Path(s.BACKUP_DIR)
    dbs, files = root / "db", root / "files"
    for d in (dbs, files):
        d.mkdir(parents=True, exist_ok=True, mode=0o700)

    # Database first: any file it mentions is already on disk, so the copy can't miss one.
    target = dbs / f"house-{today.isoformat()}.db"
    part = target.with_suffix(".part")
    part.unlink(missing_ok=True)
    with closing(sqlite3.connect(source / "house.db", timeout=30)) as a, closing(sqlite3.connect(part)) as b:
        a.backup(b)
        b.execute("PRAGMA journal_mode = DELETE")
        if b.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise RuntimeError("The database copy is damaged")
        wanted = mentioned(b)
    part.chmod(0o600)

    for item_id, size in wanted.items():
        copy = files / item_id
        if copy.is_file() and copy.stat().st_size == size:
            continue
        original = source / "files" / item_id
        if not original.is_file():
            # Only fine if it was deleted or replaced since the copy above was taken.
            with closing(sqlite3.connect(source / "house.db", timeout=30)) as now:
                if item_id in mentioned(now):
                    raise RuntimeError(f"File {item_id} is missing")
            continue
        tmp = files / f"{item_id}.part"
        shutil.copyfile(original, tmp)
        if tmp.stat().st_size != size:
            raise RuntimeError(f"File {item_id} did not copy completely")
        os.replace(tmp, copy)

    copies = sorted(dbs.glob("house-*.db"))
    changed = not copies or not same(copies[-1], part)
    if changed:
        os.replace(part, target)
        tidy(dbs, files, s.BACKUP_KEEP)
    else:
        part.unlink()

    return target if changed else None


def tidy(dbs: Path, files: Path, count: int) -> None:
    """Keeps the newest `count` databases, however old, and the files they mention."""
    copies = sorted(dbs.glob("house-*.db"))
    for f in copies[:-count]:
        f.unlink()
    keep: set[str] = set()
    for f in copies[-count:]:
        with closing(sqlite3.connect(f)) as db:
            keep |= set(mentioned(db))
    for f in files.iterdir():
        if f.name not in keep:
            f.unlink()


if __name__ == "__main__":
    try:
        saved = run(Settings())
        print(f"Backed up to {saved}" if saved else "Nothing has changed since the last backup")
    except Exception as e:  # noqa: BLE001 - shown by systemctl status
        sys.exit(f"Backup failed: {e}")
