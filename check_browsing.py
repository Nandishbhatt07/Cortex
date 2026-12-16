"""Exercise the built app in Chromium against a disposable 10k workspace."""
import os
import secrets
import socket
import subprocess
import time
from threading import Thread

import uvicorn
from fastapi.testclient import TestClient

from api import create_app
from benchmark_browsing import seed
from benchmark_search import temporary_database
from database import ROOT, connect


def exercise():
    with temporary_database() as url, socket.socket() as sock:
        app = create_app(url)
        password = secrets.token_hex(20)
        with TestClient(app, base_url="http://localhost") as client:
            client.post("/api/auth/register", json={"username":"bench","password":password}).raise_for_status()
            space = client.get("/api/workspaces").json()[0]["id"]
        with connect(url) as db:
            seed(db,space,10000)
        sock.bind(("127.0.0.1",0))
        server = uvicorn.Server(uvicorn.Config(app,log_level="warning",access_log=False))
        thread = Thread(target=server.run, kwargs={"sockets":[sock]},daemon=True)
        thread.start()
        try:
            end = time.monotonic()+20
            while not server.started:
                if time.monotonic()>end or not thread.is_alive():
                    raise RuntimeError("Test server failed to start")
                time.sleep(.05)
            tools = ROOT/".local"/"ui-test"
            env = dict(os.environ, NODE_PATH=str(tools/"node_modules"),
                       PLAYWRIGHT_BROWSERS_PATH=str(tools/"browsers"),
                       CORTEX_TEST_PASSWORD=password)
            subprocess.run(["node.exe","frontend/tests/scale-browser.cjs",str(sock.getsockname()[1])],
                           cwd=ROOT, env=env, timeout=150, check=True)
        finally:
            server.should_exit = True
            thread.join(timeout=10)


if __name__ == "__main__":
    exercise()
