from datetime import date, timedelta
import json
import shutil
import sqlite3
import struct
import uuid

import pytest

import backup
from config import Settings
from tests.test_items import client, link

ROOM, SOFA, LAMP = (str(uuid.UUID(int=n)) for n in (1, 2, 3))


def glb(name="Living room", objects=((SOFA, "Sofa"), (LAMP, "Lamp")), change=lambda g: None, data=b"\0" * 64):
    g = {
        "asset": {"version": "2.0"}, "buffers": [{"byteLength": len(data)}],
        "scenes": [{"nodes": list(range(len(objects))), "extras": {"room": {"id": ROOM, "name": name}}}],
        "nodes": [{"name": n, "extras": {"id": i, "category": "Furniture"}} for i, n in objects],
    }
    change(g)
    head = json.dumps(g).encode()
    head += b" " * (-len(head) % 4)
    return (struct.pack("<4sII", b"glTF", 2, 28 + len(head) + len(data)) + struct.pack("<I4s", len(head), b"JSON") + head
            + struct.pack("<I4s", len(data), b"BIN\0") + data)


def test_add_and_load_a_room():
    c = client()
    data = glb()
    r = c.post("/api/rooms", content=data)
    assert r.status_code == 201 and r.json()["name"] == "Living room"
    assert [o["name"] for o in r.json()["objects"]] == ["Sofa", "Lamp"]
    v = client("viewer")
    [room] = v.get("/api/rooms").json()
    f = v.get(f"/api/rooms/{ROOM}/{room['file']}")
    assert f.content == data and f.headers["cache-control"].startswith("private")


def test_uploading_again_replaces_it_and_documents_stay(data_dir):
    c = client()
    first = c.post("/api/rooms", content=glb()).json()
    note = link(c, target_key=SOFA).json()
    second = c.post("/api/rooms", content=glb(name="Front room")).json()
    assert second["file"] != first["file"] and [r["name"] for r in c.get("/api/rooms").json()] == ["Front room"]
    assert c.get(f"/api/rooms/{ROOM}/{first['file']}").status_code == 404
    assert {f.name for f in (data_dir / "files").iterdir()} == {first["file"], second["file"]}
    assert [i["id"] for i in c.get("/api/items").json()] == [note["id"]]


def test_only_admins_change_rooms(data_dir):
    a, e, v = client(), client("editor"), client("viewer")
    a.post("/api/rooms", content=glb())
    for c in (e, v):
        assert c.post("/api/rooms", content=glb()).status_code == 403
        assert c.delete(f"/api/rooms/{ROOM}").status_code == 403
    assert a.delete(f"/api/rooms/{ROOM}").status_code == 204
    assert a.get("/api/rooms").json() == []
    assert a.delete(f"/api/rooms/{ROOM}").status_code == 404
    [old] = a.get("/api/earlier-rooms").json()
    for c in (e, v):
        assert c.get("/api/earlier-rooms").status_code == 403
        assert c.post(f"/api/earlier-rooms/{ROOM}/{old['file']}/restore").status_code == 403
        assert c.delete(f"/api/earlier-rooms/{ROOM}/{old['file']}").status_code == 403


def names(c, path): return [r["name"] for r in c.get(path).json()]


def test_going_back_swaps_the_versions_and_can_be_undone():
    c = client()
    first, second = (c.post("/api/rooms", content=glb(name=n)).json() for n in ("First", "Second"))
    back = c.post(f"/api/earlier-rooms/{ROOM}/{first['file']}/restore")
    assert back.status_code == 200 and back.json() == first
    assert c.get("/api/rooms").json() == [first] and c.get("/api/earlier-rooms").json() == [second]
    assert c.get(f"/api/rooms/{ROOM}/{first['file']}").content == glb(name="First")
    assert c.post(f"/api/earlier-rooms/{ROOM}/{second['file']}/restore").json() == second
    assert names(c, "/api/rooms") == ["Second"] and names(c, "/api/earlier-rooms") == ["First"]
    assert c.post(f"/api/earlier-rooms/{ROOM}/{second['file']}/restore").status_code == 404


def test_a_removed_room_can_be_put_back_with_its_documents():
    c = client()
    room = c.post("/api/rooms", content=glb()).json()
    note = link(c, target_key=SOFA).json()
    c.delete(f"/api/rooms/{ROOM}")
    assert c.post(f"/api/earlier-rooms/{ROOM}/{room['file']}/restore").json() == room
    assert c.get("/api/earlier-rooms").json() == [] and [i["id"] for i in c.get("/api/items").json()] == [note["id"]]


def test_only_the_newest_earlier_versions_are_kept(data_dir):
    c = client(ROOM_VERSIONS=2)
    for n in "ABCD":
        c.post("/api/rooms", content=glb(name=n))
    other = str(uuid.UUID(int=9))
    def rename(g): g["scenes"][0]["extras"]["room"]["id"] = other
    c.post("/api/rooms", content=glb(name="Other", change=rename))
    assert names(c, "/api/earlier-rooms") == ["C", "B"] and names(c, "/api/rooms") == ["D", "Other"]
    c.delete(f"/api/rooms/{ROOM}")
    assert names(c, "/api/earlier-rooms") == ["D", "C"]
    assert len(list((data_dir / "files").iterdir())) == 3


def test_an_earlier_version_can_be_deleted_for_good_but_not_the_current_one(data_dir):
    c = client()
    first, second = (c.post("/api/rooms", content=glb(name=n)).json() for n in ("First", "Second"))
    assert c.delete(f"/api/earlier-rooms/{ROOM}/{second['file']}").status_code == 404
    assert c.delete(f"/api/earlier-rooms/{ROOM}/{first['file']}").status_code == 204
    assert c.get("/api/earlier-rooms").json() == [] and [f.name for f in (data_dir / "files").iterdir()] == [second["file"]]


def outside(g): g["images"] = [{"uri": "https://example.com/x.png"}]
def no_room(g): del g["scenes"][0]["extras"]
def odd_id(g): g["scenes"][0]["extras"]["room"]["id"] = "../../x"
def bad_node(g): g["scenes"][0]["nodes"] = [99]
def not_objects(g): g["nodes"] = 5
def odd_buffers(g): g["buffers"] = 5


@pytest.mark.parametrize("data", [
    b"", b"glTF", b"%PDF-1.7\n" + b"x" * 99, glb()[:-4], glb()[:20] + b"[" * (len(glb()) - 20), glb(objects=()),
    glb(objects=((SOFA, "A"), (SOFA, "B"))),
    *(glb(change=f) for f in (outside, no_room, odd_id, bad_node, not_objects, odd_buffers)),
])
def test_other_files_are_refused_and_leave_nothing(data, data_dir):
    c = client()
    assert c.post("/api/rooms", content=data).status_code == 415
    assert not list((data_dir / "incoming").iterdir()) and not list((data_dir / "files").iterdir())


def test_rooms_have_their_own_size_limit():
    big = glb(data=b"\0" * 1024 * 1024 * 2)
    assert client(MAX_FILE_MB=1).post("/api/rooms", content=big).status_code == 201
    assert client(MAX_ROOM_MB=1).post("/api/rooms", content=big).status_code == 413


def test_an_older_database_gets_the_rooms_table_and_keeps_its_items(data_dir):
    link(client())
    db = sqlite3.connect(data_dir / "house.db")
    db.executescript("DROP TABLE rooms; DROP TABLE room_versions; PRAGMA user_version = 1;")
    db.close()
    c = client()
    assert len(c.get("/api/items").json()) == 1 and c.get("/api/rooms").json() == []


def test_a_database_with_rooms_gets_the_versions_table_and_keeps_its_rooms(data_dir):
    room = client().post("/api/rooms", content=glb()).json()
    db = sqlite3.connect(data_dir / "house.db")
    db.executescript("DROP TABLE room_versions; PRAGMA user_version = 2;")
    db.close()
    c = client()
    assert c.get("/api/rooms").json() == [room] and c.get("/api/earlier-rooms").json() == []


def test_backup_includes_earlier_versions(tmp_path):
    s = Settings(_env_file=None, DEV_USER="x@example.com", BACKUP_DIR=str(tmp_path / "b"))
    c = client()
    files = {c.post("/api/rooms", content=glb(name=n)).json()["file"] for n in "AB"}
    backup.run(s)
    assert {f.name for f in (tmp_path / "b/files").iterdir()} == files


def test_backup_includes_rooms_and_works_next_to_older_copies(tmp_path, data_dir):
    s = Settings(_env_file=None, DEV_USER="x@example.com", BACKUP_DIR=str(tmp_path / "b"), BACKUP_KEEP=2)
    day = date(2027, 1, 3)
    c = client()
    old = backup.run(s, day)
    db = sqlite3.connect(old)
    db.execute("DROP TABLE rooms")
    db.close()
    data = glb()
    room = c.post("/api/rooms", content=data).json()
    copy = backup.run(s, day + timedelta(weeks=1))
    assert (tmp_path / "b/files" / room["file"]).read_bytes() == data
    c.post("/api/rooms", content=glb(name="Newer"))
    backup.run(s, day + timedelta(weeks=2))
    assert (tmp_path / "b/files" / room["file"]).exists()  # the older copy still needs it

    shutil.rmtree(data_dir)
    data_dir.mkdir()
    shutil.copy(copy, data_dir / "house.db")
    shutil.copytree(tmp_path / "b/files", data_dir / "files")
    assert client().get(f"/api/rooms/{ROOM}/{room['file']}").content == data
