"""Run a reproducible local search evaluation in a disposable PostgreSQL schema."""
import json
import math
import os
import platform
import secrets
import subprocess
import time
from contextlib import contextmanager
from statistics import median

from fastapi.testclient import TestClient
from psycopg import sql
from psycopg.conninfo import make_conninfo

from api import create_app
from database import connect, database_url
from search import SearchInput, statement

# One intended document per query. The last query is a negative control.
TARGETS = [
    ("Graph traversal", "Compare depth first and breadth first walks in a maze.", ["algorithms"], None),
    ("Database indexes", "How PostgreSQL handles membership lookups.", ["databases"], None),
    ("Operating systems", "Compare round robin and priority scheduling.", ["courses"], None),
    ("Shortest path", "Dijkstra uses a priority queue.", ["graphs"], None),
    ("Recovery notes", "Restoring backups after a failed migration.", ["postgresql"], None),
    ("Queue lab", "Compare eviction strategies.", ["caching"], None),
    ("Graph tools", "Python reference for network analysis.", ["research"], "https://networkx.org/"),
    ("Debugging a service", "Trace failures across processes.", ["observability"], None),
    ("Distributed consensus", "Raft elects a leader.", ["systems"], None),
    ("Data structures", "Represent a tree as linked nodes.", ["algorithms"], None),
]
CASES = [
    ("graph traversal", "Graph traversal"),
    ("database index", "Database indexes"),
    ("round robin scheduling", "Operating systems"),
    ("priority queue", "Shortest path"),
    ("restore backup", "Recovery notes"),
    ("caching", "Queue lab"),
    ("networkx.org", "Graph tools"),
    ("service failure", "Debugging a service"),
    ("consensus", "Distributed consensus"),
    ("tree nodes", "Data structures"),
    ("shortest path", "Shortest path"),
    ("OS scheduler", "Operating systems"),
    ("xylophone", None),
]
FILLERS = 5000
ROUNDS = 8


@contextmanager
def temporary_database():
    name = "search_eval_" + secrets.token_hex(10)
    with connect(database_url()) as db:
        db.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(name)))
    try:
        yield make_conninfo(database_url(), options="-c search_path=" + name)
    finally:
        with connect(database_url()) as db:
            db.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(name)))


def seed(db, space):
    topics = ["graph theory", "database migration", "round robin", "priority inversion",
              "data analysis", "service monitoring", "graph traversal", "scheduling",
              "caching", "consensus", "network analysis", "tree rotation", "queue design",
              "memory allocation", "shortest path", "distributed storage", "indexes"]
    with db.cursor().copy("COPY notes (workspace_id,title,body,tags,source_url) FROM STDIN") as batch:
        for row in TARGETS:
            batch.write_row((space, *row))
        for i in range(FILLERS):
            first, second = topics[i % len(topics)], topics[(i * 7 + 3) % len(topics)]
            batch.write_row((space, f"Seminar log {i}", f"Review {first}. Discuss {second} next week.",
                             ["seminar"], None))
    db.execute("SELECT gin_clean_pending_list('notes_full_text'::regclass)")
    db.execute("ANALYZE notes")


def previous_top_five(rows, query):
    # Reproduce v0.3 substring matching in most-recent-first order.
    matches = []
    for row in rows:
        fields = [row["title"], row["body"], row["source_url"], *row["tags"]]
        if any(query.lower() in value.lower() for value in fields if value):
            matches.append(row["title"])
            if len(matches) == 5:
                break
    return matches


def evaluate(url):
    with TestClient(create_app(url), base_url="http://localhost") as client:
        client.post("/api/auth/register", json={
            "username": "benchmark", "password": secrets.token_hex(20)
        }).raise_for_status()
        space = client.get("/api/workspaces").json()[0]["id"]
        endpoint = f"/api/workspaces/{space}/search"
        with connect(url) as db:
            seed(db, space)
            rows = db.execute("""SELECT title,body,tags,source_url FROM notes
                                 WHERE workspace_id=%s ORDER BY updated_at DESC,id DESC""",
                              (space,)).fetchall()
            server = db.execute("SHOW server_version").fetchone()["server_version"]
            plan_query = "networkx.org"
            query, args = statement(space, SearchInput(q=plan_query, limit=5))
            plan = db.execute("EXPLAIN (ANALYZE, FORMAT JSON) " + query, args).fetchone()["QUERY PLAN"]
        cases = []
        times, errors = [], []
        for round_id in range(ROUNDS + 1):
            for q, target in CASES:
                start = time.perf_counter()
                try:
                    response = client.post(endpoint, json={"q": q, "limit": 5})
                    response.raise_for_status()
                    hits = [row["title"] for row in response.json()["hits"]]
                except Exception as exc:
                    errors.append({"round": round_id, "q": q, "error": type(exc).__name__})
                    hits = []
                elapsed = (time.perf_counter() - start) * 1000
                if round_id:
                    times.append(elapsed)
                else:
                    before = previous_top_five(rows, q)
                    cases.append({"query": q, "expected": target, "first": next(iter(hits), None),
                                  "old_hit": target in before, "hit": target in hits})
    positives = [case for case in cases if case["expected"]]
    return {
        "commit": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
        "environment": {"postgres": server, "python": platform.python_version(),
                        "os": platform.platform(), "cpu": platform.machine(), "logical_cores": os.cpu_count()},
        "items": len(rows), "positive_queries": len(positives),
        "old_hits_at_5": sum(case["old_hit"] for case in positives),
        "hits_at_5": sum(case["hit"] for case in positives),
        "negative_control_pass": cases[-1]["first"] is None,
        "selective_plan": {"query": plan_query, "used_gin": "notes_full_text" in json.dumps(plan)},
        "scope": "FastAPI TestClient with session and DB connection per request, no network or UI",
        "concurrency": 1, "warmup": len(CASES), "rounds": ROUNDS, "requests": len(times),
        "p50_ms": round(median(times), 2),
        "p95_ms": round(sorted(times)[math.ceil(len(times) * 0.95) - 1], 2),
        "errors": errors, "judgments": cases,
    }


if __name__ == "__main__":
    with temporary_database() as url:
        result = evaluate(url)
    print(json.dumps(result, indent=2))
    if result["errors"] or not result["negative_control_pass"]:
        raise SystemExit(1)
