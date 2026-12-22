import time
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import Depends
from fastapi.testclient import TestClient
from pydantic import ValidationError

from auth import require
from config import Settings
from main import create_app

TEAM = "https://team.cloudflareaccess.com"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


class Keys:
    def get_signing_key_from_jwt(self, token):
        return SimpleNamespace(key=KEY.public_key())


class KeysDown:
    def get_signing_key_from_jwt(self, token):
        raise jwt.PyJWKClientConnectionError("offline")


def settings(**kw):
    base = dict(ACCESS_TEAM_URL=TEAM, HOUSE_AUD="house", API_AUD="api", WORKER_CLIENT_ID="worker.access",
                ADMINS=["Owner@example.com"], EDITORS=["editor@example.com"])
    return Settings(_env_file=None, **{**base, **kw})


def sign(aud, key=KEY, **claims):
    now = int(time.time())
    return jwt.encode({"iss": TEAM, "aud": [aud], "iat": now, "exp": now + 300, **claims}, key, algorithm="RS256")


def headers(email="owner@example.com", **over):
    h = {"cf-access-jwt-assertion": sign("api", common_name="worker.access"), "x-house-user": sign("house", email=email)}
    h.update(over)
    return {k: v for k, v in h.items() if v}


@pytest.fixture
def client():
    app = create_app(settings(), Keys())

    @app.post("/api/test-edit")
    def edit(user=Depends(require("editor"))):
        return {"ok": True}

    @app.delete("/api/test-delete")
    def delete(user=Depends(require("admin"))):
        return {"ok": True}

    return TestClient(app)


@pytest.mark.parametrize("email,role", [
    ("owner@example.com", "admin"), ("OWNER@example.com", "admin"), ("editor@example.com", "editor"), ("family@example.com", "viewer"),
])
def test_role_comes_from_the_verified_email(client, email, role):
    assert client.get("/api/me", headers=headers(email)).json() == {"email": email.lower(), "role": role}


@pytest.mark.parametrize("over,status", [
    ({"x-house-user": None}, 401),
    ({"cf-access-jwt-assertion": None}, 401),
    ({"x-house-user": "rubbish"}, 401),
    ({"x-house-user": sign("house", key=OTHER_KEY, email="owner@example.com")}, 401),       # forged
    ({"x-house-user": sign("dashboard", email="owner@example.com")}, 401),                 # another app's sign-in
    ({"x-house-user": sign("house", email="owner@example.com", exp=int(time.time()) - 60)}, 401),
    ({"x-house-user": sign("house", email="owner@example.com", iss="https://evil.example")}, 401),
    ({"x-house-user": sign("house", common_name="script")}, 403),                          # not a person
    ({"cf-access-jwt-assertion": sign("api", common_name="other.access")}, 403),           # not the website
    ({"cf-access-jwt-assertion": sign("api", email="family@example.com")}, 403),
])
def test_everything_else_is_refused(client, over, status):
    assert client.get("/api/me", headers=headers(**over)).status_code == status


def test_unsigned_token_is_refused(client):
    now = int(time.time())
    token = jwt.encode({"iss": TEAM, "aud": "house", "iat": now, "exp": now + 300, "email": "owner@example.com"}, None, algorithm="none")
    assert client.get("/api/me", headers=headers(**{"x-house-user": token})).status_code == 401


def test_roles_are_enforced(client):
    def call(method, path, email):
        return client.request(method, path, headers=headers(email)).status_code

    assert call("POST", "/api/test-edit", "family@example.com") == 403
    assert call("POST", "/api/test-edit", "editor@example.com") == 200
    assert call("DELETE", "/api/test-delete", "editor@example.com") == 403
    assert call("DELETE", "/api/test-delete", "owner@example.com") == 200


def test_health_is_open_and_says_nothing(client):
    assert client.get("/api/health").json() == {"ok": True}
    assert client.get("/openapi.json").status_code == 404


def test_keys_unavailable_is_not_a_way_in():
    assert TestClient(create_app(settings(), KeysDown())).get("/api/me", headers=headers()).status_code == 503


@pytest.mark.parametrize("bad", [{"HOUSE_AUD": ""}, {"API_AUD": " "}, {"WORKER_CLIENT_ID": ""}, {"ACCESS_TEAM_URL": "http://x"}, {"API_AUD": "house"}])
def test_refuses_to_start_half_configured(bad):
    with pytest.raises(ValidationError):
        settings(**bad)


@pytest.mark.parametrize("value", ["a@x.com, B@x.com", '["a@x.com", "b@x.com"]', "a@x.com,b@x.com,"])
def test_emails_can_be_listed_with_commas(monkeypatch, value):
    monkeypatch.setenv("ADMINS", value)
    monkeypatch.setenv("EDITORS", "")
    s = Settings(_env_file=None, DEV_USER="x@example.com")
    assert s.ADMINS == ["a@x.com", "b@x.com"] and s.EDITORS == []
