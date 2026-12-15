"""Offline Windows recovery drill. Creates a disposable cluster, never uses DATABASE_URL."""
import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import zipfile
from contextlib import contextmanager
from pathlib import Path

from fastapi.testclient import TestClient
from psycopg.conninfo import make_conninfo

import backup
import embeddings
import worker
from api import create_app
from database import ROOT, connect
from local_db import BIN, LOCAL

PREVIOUS = "7d9d6e2"
NOTE = {"title": "Conference", "body": "Opening on Thursday", "tags": ["events"]}
ORIGINAL = {"title": "Conference", "body": "Opening on Wednesday"}
DOCUMENT = b"Research agenda\nWorkshop starts at noon."


@contextmanager
def cluster(folder):
    password = secrets.token_hex(24)
    pw = folder / "password"
    pw.write_text(password, encoding="ascii")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    data = folder / "cluster"
    subprocess.run([BIN / "initdb.exe", "-D", data, "-U", "postgres", "--locale=C",
                    "--encoding=UTF8", "--auth=scram-sha-256", f"--pwfile={pw}"],
                   stdout=subprocess.DEVNULL, check=True)
    ctl = [BIN / "pg_ctl.exe", "-D", data, "-w"]
    subprocess.run([*ctl, "-l", folder / "log", "-o", f"-h 127.0.0.1 -p {port}", "start"],
                   stdout=subprocess.DEVNULL, check=True)
    try:
        settings = dict(host="127.0.0.1", port=port, user="postgres", password=password)
        with connect(make_conninfo(**settings, dbname="postgres")) as db:
            db.autocommit = True
            if not Path(db.execute("SHOW data_directory").fetchone()["data_directory"]).samefile(data):
                raise RuntimeError("Unexpected PostgreSQL cluster")
            db.execute("CREATE DATABASE source")
            db.execute("CREATE DATABASE recovered")
        yield (make_conninfo(**settings, dbname="source"), make_conninfo(**settings, dbname="recovered"))
    finally:
        subprocess.run([*ctl, "-m", "fast", "stop"], stdout=subprocess.DEVNULL, check=True)


def prepare(url, credentials):
    with TestClient(create_app(url), base_url="http://localhost") as client:
        client.post("/api/auth/register", json=credentials).raise_for_status()
        space = client.get("/api/workspaces").json()[0]["id"]
        base = f"/api/workspaces/{space}"
        item = client.post(base + "/notes", json=ORIGINAL).headers["location"]
        client.put(item, json=NOTE).raise_for_status()
        upload = client.post(base + "/documents", content=DOCUMENT, headers={"X-Filename":"lab.txt"})
        upload.raise_for_status()
        with connect(url) as db:
            db.autocommit = True
            if not worker.process_one(db):
                raise RuntimeError("Document was not processed")
            while embeddings.process_batch(db):
                pass
        doc = client.get(base + "/documents/" + str(upload.json()["id"])).json()["note_id"]
        return base, item, base + "/notes/" + str(doc), client.cookies["cortex_session"]


def check(url, credentials, fixture, expected):
    base, item, doc, cookie = fixture
    with TestClient(create_app(url), base_url="http://localhost") as client:
        if client.get("/api/auth/me", headers={"Cookie": "cortex_session=" + cookie}).status_code != 401:
            raise RuntimeError("Backup retained a session")
        client.post("/api/auth/login", json=credentials).raise_for_status()
        if client.get(item).json()["body"] != expected:
            raise RuntimeError("Incorrect live revision")
        if client.get(doc + "/file").content != DOCUMENT:
            raise RuntimeError("Incorrect file bytes")
        versions = item + "/versions"
        oldest = client.get(versions).json()[-1]["id"]
        if client.get(f"{versions}/{oldest}").json()["body"] != ORIGINAL["body"]:
            raise RuntimeError("Missing history")
        result = client.post(base + "/search", json={"q":"workshop", "mode":"hybrid"}).json()
        if result["hits"][0]["title"] != "lab" or result["indexing"]:
            raise RuntimeError("Missing restored search data")


def exercise_previous(folder, url, credentials, item):
    # Use the preceding API in a different interpreter, with today's restored data.
    old = folder / "previous"
    archive = folder / "previous.zip"
    subprocess.run(["git", "archive", "--format=zip", "-o", archive, PREVIOUS,
                    "*.py", "migrations", "web", "pyproject.toml"], cwd=ROOT, check=True)
    with zipfile.ZipFile(archive) as files:
        files.extractall(old)
    script = """
import json, sys, tomllib
from pathlib import Path
from fastapi.testclient import TestClient
from api import create_app
url, credentials, item, note = json.load(sys.stdin)
app = create_app(url)
with TestClient(app, base_url='http://localhost') as client:
    if app.version != tomllib.loads(Path("pyproject.toml").read_text(encoding="utf-8"))["project"]["version"]:
        raise RuntimeError('Wrong rollback version')
    client.post('/api/auth/login', json=credentials).raise_for_status()
    if client.get(item).json()['body'] != note['body']:
        raise RuntimeError('Previous release could not read the restored note')
    client.put(item, json={**note, 'body': 'Updated during rollback'}).raise_for_status()
"""
    env = {k:v for k,v in os.environ.items() if k not in ("CORTEX_RELEASE", "DATABASE_URL", "PYTHONPATH")}
    subprocess.run([sys.executable, "-c", script], input=json.dumps([url, credentials, item, NOTE]),
                   text=True, env=env, cwd=old, check=True)


def expect_refusal(action, message):
    try:
        action()
    except (ValueError, FileExistsError) as exc:
        if message not in str(exc):
            raise
        return
    raise RuntimeError("Missing guard: " + message)


def main():
    credentials = {"username": "recovery_user", "password": secrets.token_hex(16)}
    with tempfile.TemporaryDirectory(dir=LOCAL) as tmp, cluster(Path(tmp)) as (source, target):
        folder = Path(tmp)
        fixture = prepare(source, credentials)
        archive = folder / "snapshot.dump"
        started = time.monotonic()
        digest = backup.dump(source, archive)
        saved = time.monotonic()
        expect_refusal(lambda: backup.dump(source, archive), "new archive")
        expect_refusal(lambda: backup.restore(target, archive, "0" * 64), "checksum")
        expect_refusal(lambda: backup.restore(source, archive, digest), "empty database")
        before = time.monotonic()
        backup.restore(target, archive, digest)
        restored = time.monotonic()
        check(target, credentials, fixture, NOTE["body"])
        exercise_previous(folder, target, credentials, fixture[1])
        with connect(target) as db:
            db.autocommit = True
            while embeddings.process_batch(db):
                pass
        check(target, credentials, fixture, "Updated during rollback")
        print(json.dumps({"archive_bytes": archive.stat().st_size,
                          "save_seconds": round(saved-started, 3),
                          "restore_seconds": round(restored-before, 3),
                          "api_rollback": PREVIOUS, "forward_read": "ok"}))


if __name__ == "__main__":
    main()
