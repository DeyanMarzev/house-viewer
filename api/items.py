"""Links, files and notes attached to the model."""
from __future__ import annotations

from typing import Annotated, Any, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, StringConstraints
from starlette.concurrency import run_in_threadpool

from auth import User, require
from store import Conflict, NotFound, Store
from uploads import first_bytes, incoming

router = APIRouter()
Editor = Annotated[User, Depends(require("editor"))]
Admin = Annotated[User, Depends(require("admin"))]

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Key = Annotated[str, StringConstraints(min_length=1, max_length=400, pattern=r"^[^\x00-\x1f]+$")]
Url = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
Body = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20_000)]
TargetKind = Literal["object", "type"]


def store(request: Request) -> Store:
    return request.app.state.store


Db = Annotated[Store, Depends(store)]


class NewItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target_kind: TargetKind
    target_key: Key
    kind: Literal["link", "note"]
    title: Title
    url: Url | None = None
    body: Body | None = None


class Changes(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: int
    title: Title | None = None
    url: Url | None = None
    body: Body | None = None
    target_kind: TargetKind | None = None
    target_key: Key | None = None


def web_link(url: str) -> str:
    """Only ordinary web pages: a javascript: or file: link could do harm when clicked."""
    try:
        parts = urlsplit(url)
        ok = parts.scheme in ("http", "https") and bool(parts.hostname) and not parts.username and not parts.password
    except ValueError:
        ok = False
    if not ok or any(c.isspace() or ord(c) < 32 for c in url):
        raise HTTPException(422, "That isn't a web address. It should start with https://")
    return url


def file_type(start: bytes) -> str | None:
    """From the content, never from the name or what the browser claims."""
    if start.startswith(b"%PDF-"):
        return "application/pdf"
    if start.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if start.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if start[:4] == b"RIFF" and start[8:12] == b"WEBP":
        return "image/webp"
    return None


def guarded(fn, *args, **kwargs) -> Any:
    try:
        return fn(*args, **kwargs)
    except NotFound:
        raise HTTPException(404, "That item no longer exists") from None
    except Conflict:
        raise HTTPException(409, "Someone else changed this. Reload to see their version") from None


@router.get("/items")
def list_items(db: Db) -> list[dict[str, Any]]:
    return db.list()


@router.post("/items", status_code=201)
def add_item(new: NewItem, user: Editor, db: Db) -> dict[str, Any]:
    if new.kind == "link":
        if not new.url:
            raise HTTPException(422, "Add the web address")
        extra = {"url": web_link(new.url)}
    else:
        if not new.body:
            raise HTTPException(422, "Write something in the note")
        extra = {"body": new.body}
    return db.add(user.email, target_kind=new.target_kind, target_key=new.target_key, kind=new.kind, title=new.title, **extra)


@router.patch("/items/{item_id}")
def change_item(item_id: str, changes: Changes, user: Editor, db: Db) -> dict[str, Any]:
    fields = {k: v for k, v in changes.model_dump(exclude={"version"}).items() if v is not None}
    if not fields:
        raise HTTPException(422, "Nothing to change")
    if ("target_kind" in fields) != ("target_key" in fields):
        raise HTTPException(422, "Nothing to change")
    kind = guarded(db.get, item_id)["kind"]
    if ("url" in fields and kind != "link") or ("body" in fields and kind != "note"):
        raise HTTPException(422, "Nothing to change")
    if "url" in fields:
        fields["url"] = web_link(fields["url"])
    return guarded(db.change, user.email, item_id, changes.version, fields)


@router.get("/items/{item_id}/history")
def item_history(item_id: str, user: Editor, db: Db) -> list[dict[str, Any]]:
    return db.history(item_id)


@router.delete("/items/{item_id}")
def bin_item(item_id: str, user: Editor, db: Db) -> dict[str, Any]:
    return guarded(db.bin, user.email, item_id, True)


@router.get("/bin")
def list_bin(user: Editor, db: Db) -> list[dict[str, Any]]:
    return db.list(deleted=True)


@router.post("/bin/{item_id}/restore")
def restore_item(item_id: str, user: Editor, db: Db) -> dict[str, Any]:
    return guarded(db.bin, user.email, item_id, False)


@router.delete("/bin/{item_id}", status_code=204)
def purge_item(item_id: str, user: Admin, db: Db) -> None:
    guarded(db.purge, user.email, item_id)


@router.post("/files", status_code=201)
async def upload(
    request: Request, user: Editor, db: Db,
    target_kind: Annotated[TargetKind, Query()],
    target_key: Annotated[Key, Query()],
    name: Annotated[Title, Query()],
) -> dict[str, Any]:
    # The name is only a label; it never decides where the file goes.
    name = name.replace("\\", "/").rsplit("/", 1)[-1].strip() or "file"
    async with incoming(request, db, db.settings.MAX_FILE_MB) as (tmp, size):
        mime = file_type(await run_in_threadpool(first_bytes, tmp))
        if not mime:
            raise HTTPException(415, "Only PDF, JPEG, PNG and WebP files can be added")
        return await run_in_threadpool(
            db.add, user.email, tmp, target_kind=target_kind, target_key=target_key, kind="file",
            title=name, file_name=name, mime=mime, size=size,
        )


@router.get("/files/{item_id}")
def download(item_id: str, db: Db) -> FileResponse:
    item = guarded(db.get, item_id)
    if item["kind"] != "file" or item["deleted_at"] or not db.file(item_id).is_file():
        raise HTTPException(404, "That file no longer exists")
    return FileResponse(
        db.file(item_id), media_type=item["mime"], filename=item["file_name"], content_disposition_type="inline",
        headers={"Cache-Control": "private, no-cache"},
    )
