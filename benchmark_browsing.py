"""Compare the old full-collection response and new APIs in an isolated schema."""
import argparse
import json
import math
import platform
import secrets
import statistics
import subprocess
import time

from fastapi.testclient import TestClient

from api import create_app
from auth import DB, User
from benchmark_search import temporary_database
from database import connect
from memory import ListedNote
from permissions import Space


def seed(db, space, size):
    db.execute("""
        INSERT INTO notes(workspace_id, title, body, tags, updated_at)
        SELECT %s, 'Memory '||to_char(i,'FM000000'),
               repeat('Reading notes on graphs and storage. ', 32) ||
               CASE WHEN i %% 20 = 0 THEN E'\\n- [ ] Practice '||i ELSE '' END,
               ARRAY['topic'||(i %% 31)], '2026-12-16 12:00+00'::timestamptz - i*interval '10 minutes'
        FROM generate_series(1,%s) i""",(space,size))
    db.execute("ANALYZE notes")
    db.execute("ANALYZE open_tasks")


def reference(space: Space, db: DB, user: User) -> list[ListedNote]:
    # 0.18 list contract, registered on the in-process benchmark app only.
    rows = db.execute("""SELECT i.*,r.review_on,p.note_id IS NOT NULL AS pinned
                         FROM library_items i
                         LEFT JOIN pins p ON p.note_id=i.id AND p.account_id=%s
                         LEFT JOIN reviews r ON r.note_id=i.id AND r.account_id=%s
                         WHERE i.workspace_id=%s ORDER BY i.updated_at DESC, i.id DESC""",
                      (user["id"], user["id"], space)).fetchall()
    for row in rows:
        if not row["pinned"]:
            del row["pinned"]
        if row["review_on"] is None:
            del row["review_on"]
    return rows


def run(size, rounds):
    with temporary_database() as url:
        app = create_app(url)
        app.get("/api/workspaces/{workspace_id}/reference", response_model_exclude_unset=True)(reference)
        with TestClient(app, base_url="http://localhost") as client:
            client.post("/api/auth/register", json={"username":"bench","password":secrets.token_hex(16)}).raise_for_status()
            space = client.get("/api/workspaces").json()[0]["id"]
            base = f"/api/workspaces/{space}"
            with connect(url) as db:
                seed(db,space,size)
                print("PostgreSQL",db.info.server_version)
            mid = size // 2
            cursor = client.get(base+f"/notes?limit=1&offset={mid-1}").json()[0]
            cases = {
                "legacy": lambda: client.get(base+"/reference"),
                "today": lambda: client.post(base+"/overview", json={"today":"2026-12-16","zone":"Asia/Kolkata"}),
                "first": lambda: client.post(base+"/browse", json={}),
                "middle": lambda: client.post(base+"/browse",json={"after":{k:cursor[k] for k in ["id","updated_at"]}}),
                "alpha": lambda: client.post(base+"/browse",json={"sort":"alpha"}),
                "tag": lambda: client.post(base+"/browse",json={"tag":"topic3"}),
            }
            times = {k:[] for k in cases}
            for i in range(rounds+2):
                for name,call in cases.items():
                    start = time.perf_counter()
                    result = call().raise_for_status()
                    elapsed = (time.perf_counter()-start)*1000
                    if i>=2:
                        times[name].append(elapsed)
                    if i==0:
                        data = result.json()
                        if name=="legacy":
                            assert len(data)==size
                        elif name=="today":
                            assert data["total"]==size and data["task_count"]==size//20
                        else:
                            assert len(data["items"])==40
                            if name=="middle":
                                assert data["items"][0]["id"]==cursor["id"]+1
                    if i==rounds+1:
                        print(json.dumps(dict(case=name,bytes=len(result.content),
                              median_ms=round(statistics.median(times[name]),2),
                              p95_ms=round(sorted(times[name])[math.ceil(rounds*.95)-1],2))))
            if app.state.workers:
                raise RuntimeError("Benchmark must not launch workers")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--size",type=int,default=10000)
    parser.add_argument("--rounds",type=int,default=20)
    args = parser.parse_args()
    if not 1500 <= args.size <= 100000 or not 1 <= args.rounds <= 200:
        parser.error("Use 1500-100000 items and 1-200 rounds")
    print(platform.platform(), platform.python_version(), args, "concurrency=1 warmup=2",
          subprocess.check_output(["git","rev-parse","--short","HEAD"], text=True).strip())
    run(args.size,args.rounds)
