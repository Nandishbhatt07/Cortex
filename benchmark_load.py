"""Exercise the HTTP server on loopback in a disposable schema with synthetic data."""
import concurrent.futures
import http.client
import json
import math
import os
import platform
import socket
import subprocess
import threading
import time
from contextlib import contextmanager
from statistics import median

import uvicorn

from api import create_app
from benchmark_search import temporary_database
from database import connect
from embeddings import process_batch
from search import has_pgvector

REQUESTS = 60
ITEMS = 200


@contextmanager
def running(url):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        app = create_app(url)
        server = uvicorn.Server(uvicorn.Config(app, access_log=False, log_level="warning"))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 30
            while not server.started:
                if not thread.is_alive() or time.monotonic() > deadline:
                    raise RuntimeError("Test server did not start")
                time.sleep(0.05)
            yield sock.getsockname()[1], app.version
        finally:
            server.should_exit = True
            thread.join(30)
            if thread.is_alive():
                raise RuntimeError("Test server did not exit")


def request(conn, path, payload=None, cookie=""):
    conn.request("POST" if payload is not None else "GET", path,
                 None if payload is None else json.dumps(payload),
                 {"Content-Type":"application/json", "Cookie":cookie})
    response = conn.getresponse()
    body = response.read()
    if response.status not in (200, 201):
        raise RuntimeError(f"HTTP {response.status}")
    return json.loads(body), response.getheader("Set-Cookie")


def measure(port, cookie, path, query, concurrency):
    barrier = threading.Barrier(concurrency, timeout=30)
    method = {"q":"maze", "mode":query} if query else None

    def client():
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
        def once():
            row, _ = request(conn, path, method, cookie)
            if method:
                row = row["hits"][0]
            if row["title"] != "Graph traversal":
                raise RuntimeError("Unexpected content")
        try:
            once()
            barrier.wait()
            samples = []
            start = time.perf_counter()
            for _ in range(REQUESTS // concurrency):
                before = time.perf_counter()
                once()
                samples.append(1000 * (time.perf_counter() - before))
            return start, time.perf_counter(), samples
        finally:
            conn.close()

    with concurrent.futures.ThreadPoolExecutor(max_workers=concurrency) as pool:
        series = [pool.submit(client) for _ in range(concurrency)]
        rows = [future.result() for future in series]
    elapsed = max(end for _,end,_ in rows) - min(start for start,_,_ in rows)
    ms = sorted(t for _,_,values in rows for t in values)
    return {"route":query or "read", "clients":concurrency, "requests":len(ms),
            "median_ms":round(median(ms),2), "p95_ms":round(ms[math.ceil(len(ms)*0.95)-1],2),
            "requests_per_second":round(len(ms)/elapsed,2)}


def benchmark():
    with temporary_database() as url, running(url) as (port, version):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
        try:
            _, session = request(conn, "/api/auth/demo", {})
            cookie = session.split(";", 1)[0]
            spaces, _ = request(conn, "/api/workspaces", cookie=cookie)
            space = spaces[0]["id"]
        finally:
            conn.close()
        with connect(url) as db:
            db.autocommit = True
            item = db.execute("SELECT id FROM notes WHERE title='Graph traversal'").fetchone()["id"]
            db.execute("""INSERT INTO notes(workspace_id,title,body)
                          SELECT %s, 'Weekly review ' || i, 'Reading about distributed consensus.'
                          FROM generate_series(1, %s) i""", (space, ITEMS-5))
            while process_batch(db):
                pass
            db.execute("ANALYZE notes")
            db.execute("ANALYZE passages")
            engine = "pgvector" if has_pgvector(db) else "array"
            pg = db.execute("SHOW server_version").fetchone()["server_version"]
        base = f"/api/workspaces/{space}"
        tests = [(base + f"/notes/{item}", None), (base+"/search","keyword"), (base+"/search","hybrid")]
        return {"commit":subprocess.check_output(["git","rev-parse","HEAD"], text=True).strip(),
                "version":version, "os":platform.system(), "cpu":platform.processor(),
                "logical_cpus":os.cpu_count(), "python":platform.python_version(),
                "postgres":pg, "scoring":engine, "items":ITEMS, "warmup_per_client":1,
                "results":[measure(port, cookie, path, mode, n)
                           for n in (1,4) for path, mode in tests]}


if __name__ == "__main__":
    print(json.dumps(benchmark(), indent=2))
