"""Scanned rooms: .glb files made by tools/export_room.py, shown over the house."""
from __future__ import annotations

import json
import struct
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, StringConstraints, ValidationError
from starlette.concurrency import run_in_threadpool

from items import Admin, Db, Title, guarded
from uploads import incoming

router = APIRouter()
MAX_HEAD = 4 * 1024 * 1024
Id = Annotated[str, StringConstraints(pattern=r"^[0-9a-f-]{36}$")]


class Extras(BaseModel):
    id: Id
    category: Title


class Node(BaseModel):
    name: Title
    extras: Extras


class Room(BaseModel):
    id: Id
    name: Title


def read_room(path: Path, size: int) -> tuple[Room, list[dict[str, str]]]:
    """The room and its objects, from the file itself. The 3D shapes are left for the viewer to check."""
    with open(path, "rb") as f:
        head = f.read(20)
        if len(head) < 20 or head[:4] != b"glTF" or head[16:20] != b"JSON":
            raise ValueError
        version, total, length = struct.unpack("<III", head[4:16])
        if version != 2 or total != size or length > MAX_HEAD:
            raise ValueError
        gltf = json.loads(f.read(length))
    # Everything must be inside the file: nothing is fetched from anywhere else.
    if any("uri" in part for part in [*gltf.get("buffers", []), *gltf.get("images", [])]):
        raise ValueError
    scene = gltf["scenes"][0]
    room = Room.model_validate(scene["extras"]["room"])
    nodes = [Node.model_validate(gltf["nodes"][i]) for i in scene["nodes"]]
    if not nodes or len({n.extras.id for n in nodes}) != len(nodes):
        raise ValueError
    return room, [{"uid": n.extras.id, "name": n.name, "category": n.extras.category} for n in nodes]


@router.get("/rooms")
def list_rooms(db: Db) -> list[dict[str, Any]]:
    return db.rooms()


@router.post("/rooms", status_code=201)
async def add_room(request: Request, user: Admin, db: Db) -> dict[str, Any]:
    """A new room, or a new version of one that is already there."""
    async with incoming(request, db, db.settings.MAX_ROOM_MB) as (tmp, size):
        try:
            room, objects = await run_in_threadpool(read_room, tmp, size)
        except (ValueError, KeyError, IndexError, TypeError, AttributeError, RecursionError, ValidationError):
            raise HTTPException(415, "That isn't a room file made with export_room") from None
        return await run_in_threadpool(db.put_room, user.email, tmp, room.id, room.name, objects, size)


@router.delete("/rooms/{room_id}", status_code=204)
def remove_room(room_id: str, user: Admin, db: Db) -> None:
    """Kept as an earlier version, so it can be put back."""
    guarded(db.remove_room, user.email, room_id)


@router.get("/earlier-rooms")
def list_earlier_rooms(user: Admin, db: Db) -> list[dict[str, Any]]:
    return db.earlier_rooms()


@router.post("/earlier-rooms/{room_id}/{file}/restore")
def restore_room(room_id: str, file: str, user: Admin, db: Db) -> dict[str, Any]:
    return guarded(db.restore_room, user.email, room_id, file)


@router.delete("/earlier-rooms/{room_id}/{file}", status_code=204)
def purge_room(room_id: str, file: str, user: Admin, db: Db) -> None:
    guarded(db.purge_room, user.email, room_id, file)


@router.get("/rooms/{room_id}/{file}")
def room_file(room_id: str, file: str, db: Db) -> FileResponse:
    room = next((r for r in db.rooms() if r["id"] == room_id and r["file"] == file), None)
    if not room or not db.file(room["file"]).is_file():
        raise HTTPException(404, "That room no longer exists")
    # A new version gets a new address, so a browser can keep this one and not fetch it every time.
    return FileResponse(db.file(room["file"]), media_type="model/gltf-binary",
                        headers={"Cache-Control": "private, max-age=2592000, immutable"})
