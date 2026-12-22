from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import shutil

import pytest
from fastapi.testclient import TestClient

import backup
from config import Settings
from main import create_app

PDF = b"%PDF-1.7\n" + b"x" * 5000
OBJ = {"target_kind": "object", "target_key": "wall-1"}


def client(role="admin", **kw):
    who = f"{role}@example.com"
    lists = {"admin": {"ADMINS": [who]}, "editor": {"EDITORS": [who]}, "viewer": {}}[role]
    return TestClient(create_app(Settings(_env_file=None, DEV_USER=who, MIN_FREE_MB=0, **lists, **kw)))


def link(c, **kw):
    return c.post("/api/items", json={**OBJ, "kind": "link", "title": "Manual", "url": "https://example.com/m?a=1", **kw})


def upload(c, data=PDF, name="Boiler manual.pdf"):
    return c.post("/api/files", params={**OBJ, "name": name}, content=data)


def test_add_link_note_and_file():
    c = client()
    assert link(c).status_code == 201
    assert c.post("/api/items", json={**OBJ, "kind": "note", "title": "Paint", "body": "Dulux, 2 coats"}).status_code == 201
    f = upload(c).json()
    assert [i["kind"] for i in c.get("/api/items").json()] == ["link", "note", "file"]
    r = c.get(f"/api/files/{f['id']}")
    assert r.content == PDF and r.headers["content-type"] == "application/pdf"
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["cache-control"] == "private, no-cache"


@pytest.mark.parametrize("url", ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "example.com", "https://", "https://a:b@example.com", "https://exa mple.com", "http://["])
def test_only_web_links(url):
    c = client()
    assert link(c, url=url).status_code == 422
    i = link(c).json()
    assert c.patch(f"/api/items/{i['id']}", json={"version": 1, "url": url}).status_code == 422


@pytest.mark.parametrize("data", [b"", b"<html><script>", b"MZ\x90\x00", b"<svg xmlns='http://www.w3.org/2000/svg'/>"])
def test_other_files_are_refused_and_leave_nothing(data, data_dir):
    c = client()
    assert upload(c, data, "manual.pdf").status_code == 415
    assert not list((data_dir / "incoming").iterdir()) and not list((data_dir / "files").iterdir())


def test_size_limit_even_when_the_size_is_not_declared(data_dir):
    c = client(MAX_FILE_MB=1)
    big = PDF + b"x" * 1024 * 1024
    assert upload(c, big).status_code == 413
    assert upload(c, (big[i:i + 65536] for i in range(0, len(big), 65536))).status_code == 413
    assert not list((data_dir / "incoming").iterdir())


def test_full_disk_is_refused():
    c = TestClient(create_app(Settings(_env_file=None, DEV_USER="a@b.c", ADMINS=["a@b.c"], MIN_FREE_MB=10**9)))
    assert upload(c).status_code == 507


def test_file_name_cannot_choose_the_place(data_dir):
    i = upload(client(), name="../../evil\\..\\x.pdf").json()
    assert i["file_name"] == "x.pdf"
    assert [f.name for f in (data_dir / "files").iterdir()] == [i["id"]]


def test_viewers_can_only_look():
    item = link(client()).json()
    f = upload(client()).json()
    v = client("viewer")
    assert len(v.get("/api/items").json()) == 2 and v.get(f"/api/files/{f['id']}").status_code == 200
    assert link(v).status_code == 403 and upload(v).status_code == 403
    p = f"/api/items/{item['id']}"
    assert [v.patch(p, json={"version": 1, "title": "x"}).status_code, v.delete(p).status_code, v.get("/api/bin").status_code,
            v.get(p + "/history").status_code] == [403] * 4


def test_bin_restore_and_delete_for_good(data_dir):
    a, e = client(), client("editor")
    f = upload(a).json()
    one, binned = f"/api/items/{f['id']}", f"/api/bin/{f['id']}"
    assert a.delete(binned).status_code == 409  # must be in the bin first
    assert e.delete(one).status_code == 200
    assert a.get("/api/items").json() == [] and a.get(f"/api/files/{f['id']}").status_code == 404
    assert e.post(binned + "/restore").status_code == 200
    assert a.get(f"/api/files/{f['id']}").content == PDF
    e.delete(one)
    assert e.delete(binned).status_code == 403
    assert a.delete(binned).status_code == 204
    assert not list((data_dir / "files").iterdir()) and a.get("/api/bin").json() == []
    assert a.delete(binned).status_code == 404


def test_changes_keep_the_old_version_and_never_overwrite_each_other():
    c = client()
    i = link(c).json()
    p = f"/api/items/{i['id']}"
    assert c.patch(p, json={"version": 1, "title": "New"}).json()["version"] == 2
    assert c.patch(p, json={"version": 1, "title": "Stale"}).status_code == 409
    h = c.get(p + "/history").json()
    assert [x["action"] for x in h] == ["changed", "added"] and h[0]["before"]["title"] == "Manual"
    with ThreadPoolExecutor(8) as pool:
        codes = list(pool.map(lambda n: c.patch(p, json={"version": 2, "title": f"T{n}"}).status_code, range(8)))
    assert sorted(codes) == [200] + [409] * 7


def test_move_to_another_object():
    c = client()
    i = link(c).json()
    p = f"/api/items/{i['id']}"
    assert c.patch(p, json={"version": 1, "target_key": "x"}).status_code == 422
    assert c.patch(p, json={"version": 1, "target_kind": "type", "target_key": "Doors|D|1"}).json()["target_kind"] == "type"


def test_backup_restores_everything(tmp_path, data_dir):
    c = client()
    link(c)
    f = upload(c).json()
    s = Settings(_env_file=None, DEV_USER="x@example.com", BACKUP_DIR=str(tmp_path / "backup"))
    copy = backup.run(s)
    before = c.get("/api/items").json()

    shutil.rmtree(data_dir)
    data_dir.mkdir()
    shutil.copy(copy, data_dir / "house.db")
    shutil.copytree(tmp_path / "backup/files", data_dir / "files")
    c = client()
    assert c.get("/api/items").json() == before
    assert c.get(f"/api/files/{f['id']}").content == PDF


def test_backup_keeps_deleted_files_until_the_last_copy_with_them_goes(tmp_path):
    c = client()
    f = upload(c).json()
    s = Settings(_env_file=None, DEV_USER="x@example.com", BACKUP_DIR=str(tmp_path / "b"), BACKUP_KEEP=2)
    day = date(2027, 1, 3)
    backup.run(s, day)
    c.delete(f"/api/items/{f['id']}")
    c.delete(f"/api/bin/{f['id']}")
    backup.run(s, day + timedelta(weeks=1))
    assert (tmp_path / "b/files" / f["id"]).exists()
    link(c)
    backup.run(s, day + timedelta(weeks=2))
    assert not (tmp_path / "b/files" / f["id"]).exists()
    assert len(list((tmp_path / "b/db").iterdir())) == 2


def test_backup_only_when_something_changed(tmp_path):
    c = client()
    i = link(c).json()
    s = Settings(_env_file=None, DEV_USER="x@example.com", BACKUP_DIR=str(tmp_path / "b"))
    day = date(2027, 1, 3)
    db = tmp_path / "b/db"
    first = backup.run(s, day)
    assert first
    # A year without changes: nothing new, and the only copy is never thrown away.
    client().get("/api/items")
    assert backup.run(s, day + timedelta(weeks=52)) is None
    assert list(db.iterdir()) == [first]
    c.patch(f"/api/items/{i['id']}", json={"version": 1, "title": "New name"})
    second = backup.run(s, day + timedelta(weeks=53))
    assert second and backup.run(s, day + timedelta(weeks=54)) is None
    # A damaged copy is replaced by a good one.
    second.write_bytes(b"broken" * 1000)
    assert backup.run(s, day + timedelta(weeks=53)) == second
    assert backup.run(s, day + timedelta(weeks=54)) is None


def test_backup_puts_back_a_file_missing_from_an_unchanged_backup(tmp_path):
    f = upload(client()).json()
    s = Settings(_env_file=None, DEV_USER="x@example.com", BACKUP_DIR=str(tmp_path / "b"))
    backup.run(s)
    (tmp_path / "b/files" / f["id"]).unlink()
    assert backup.run(s) is None
    assert (tmp_path / "b/files" / f["id"]).read_bytes() == PDF
