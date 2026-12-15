"""Exercise a trusted Windows release without using the developer's database."""
import argparse
import hashlib
import json
import os
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from zipfile import ZipFile

import httpx2

import check_conversations
import check_live
import check_reflection


def ports():
    with socket.socket() as a, socket.socket() as b:
        a.bind(("127.0.0.1", 0))
        b.bind(("127.0.0.1", 0))
        return a.getsockname()[1], b.getsockname()[1]


def unpack(archive, expected, root):
    with archive.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError("Archive checksum mismatch")
    with ZipFile(archive) as release:
        for member in release.namelist():
            path = Path(member)
            if (path.anchor or ".." in path.parts or path.name.lower().startswith(".env")
                    or path.suffix.lower() in {".log", ".dump"} or path.name == "admin.txt"
                    or member.startswith((".local/data/", ".git/"))):
                raise ValueError("Unexpected release content")
        release.extractall(root)
    return json.loads((root / "portable-release.json").read_text())["version"]


def smoke(archive, expected):
    with tempfile.TemporaryDirectory(dir=archive.parent) as tmp:
        root = Path(tmp).resolve()
        version = unpack(archive, expected, root)
        print("Verified archive", version, flush=True)
        http, pg = ports()
        temp = root / ".local/tmp"
        temp.mkdir()
        env = {k: os.environ[k] for k in ("SystemRoot", "WINDIR", "USERPROFILE", "LOCALAPPDATA",
                                           "APPDATA", "COMSPEC") if k in os.environ}
        env.update(CORTEX_PORT=str(http), CORTEX_PG_PORT=str(pg), TEMP=str(temp), TMP=str(temp),
                   PATH=os.environ["SystemRoot"] + r"\System32;" + os.environ["SystemRoot"])
        python = root / ".local/runtime/python/python.exe"
        cmd = [python, "-E", "-s"]
        args = dict(cwd=root, env=env)
        subprocess.run([*cmd, "-c", """import os, sys, pathlib, fastapi, psycopg, onnxruntime
root = pathlib.Path.cwd()
assert all(pathlib.Path(p).resolve().is_relative_to(root) for p in sys.path if p)
print("Bundled interpreter", sys.executable)
"""], **args, check=True)
        proc = subprocess.Popen([*cmd, "start_cortex.py"], **args)
        try:
            with httpx2.Client(base_url=f"http://127.0.0.1:{http}", timeout=150, trust_env=False) as client:
                deadline = time.monotonic() + 120
                while proc.poll() is None and time.monotonic() < deadline:
                    try:
                        ready = client.get("/health/ready", timeout=4)
                        if ready.status_code == 200 and ready.json()["version"] == version:
                            break
                    except httpx2.TransportError:
                        pass
                    time.sleep(1)
                else:
                    raise RuntimeError("Portable server did not become ready")
                if "/_next/" not in client.get("/").raise_for_status().text:
                    raise RuntimeError("Frontend missing")
                subprocess.run([*cmd, "-c", """from database import connect, database_url
import os
with connect(database_url()) as db:
    assert db.info.port == int(os.environ['CORTEX_PG_PORT'])
    assert db.execute('select count(*) as n from accounts').fetchone()['n'] == 0
    assert db.execute('select count(*) as n from notes').fetchone()['n'] == 0
    print("Verified clean database")
"""], **args, check=True)
                check_live.check(client, seed=15)
                check_conversations.check(client)
                check_reflection.check(client)
                check_reflection.check(client, evening=True)
                print("Release checks passed")
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=15)
            if (root / ".local/data/postmaster.pid").exists():
                subprocess.run([*cmd, "local_db.py", "stop"], **args, check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--sha256", required=True)
    options = parser.parse_args()
    if not __debug__:
        raise RuntimeError("Run with assertions enabled")
    smoke(options.archive.resolve(), options.sha256)
