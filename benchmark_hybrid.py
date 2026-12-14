"""Held-out local retrieval comparison. Run after installing the pinned model."""
import json
import math
import os
import platform
import secrets
import subprocess
import time
from statistics import median

import onnxruntime
from fastapi.testclient import TestClient

import embeddings
from api import create_app
from benchmark_search import temporary_database
from database import connect
from model_files import MODEL, REVISION, ROOT
from search import MIN_COSINE, RRF_K, has_pgvector

# Freeze the judgments before running this benchmark. Each tuple has one
# intended item and one unseen query. Do not use these cases to tune weights.
CASES = [
    ("Photo archive", "Reduce the storage size of pictures with JPEG compression.", "shrink image files"),
    ("Rail itinerary", "Travel from Bengaluru to Chennai on the overnight express.", "night train to Chennai"),
    ("Leaky tap", "Replace the worn rubber washer in the kitchen faucet.", "fix a dripping sink"),
    ("Office move", "Reserve a van to relocate desks and chairs to the new building.", "transport furniture"),
    ("Hiring loop", "Assess candidates with a coding exercise and a system design interview.", "software engineer recruitment"),
    ("On-call rotation", "The primary responder takes weekend alerts for service outages.", "who handles incidents on Saturday"),
    ("Tuition waiver", "The university offers financial aid for graduate students.", "scholarships for a master's degree"),
    ("Street trees", "Plant native trees to shade the footpaths and cool the neighbourhood.", "reduce urban heat"),
    ("Expense policy", "Submit receipts within seven days for business travel reimbursement.", "when can I claim trip costs"),
    ("Cold storage", "Perishable food must be kept in the refrigerator.", "preserving groceries at low temperature"),
    ("DNS resolver", "Cache name lookups until the record lifetime elapses.", "DNS resolver"),
    ("Columnar storage", "Parquet stores the values of each column together.", "Parquet column"),
    ("Vision pipeline", "The camera detects defects using a convolutional neural network.", "camera defects"),
    ("Concurrency lab", "The dining philosophers can deadlock when each holds a fork.", "dining philosophers deadlock"),
    ("Event ingestion", "Kafka consumer groups rebalance partitions.", "Kafka partitions"),
    ("Defect LED721", "The dashboard rounds the invoice total twice.", "LED721"),
    ("Meeting minutes", "Book room Kestrel for Thursday's architecture review.", "room Kestrel"),
    ("Battery logs", "Measure standby power on the prototype.", "standby power"),
    ("Invoice parser", "Extract the tax amount from receipts.", "receipt tax"),
    ("Spring garden", "Sow basil and tomato seeds in small pots.", "tomato seeds"),
]
NEGATIVES = ["medieval lute tablature", "quasar spectroscopy"]
TOPICS = ["travel", "image processing", "architecture", "thermal models", "furniture",
          "rotation", "network", "storage", "engineering", "campus", "invoices",
          "reviews", "lighting", "water", "parsing", "plants", "operating costs"]
MODES = ("keyword", "semantic", "hybrid")
FILLERS = 1000
ROUNDS = 3


def evaluate(url):
    with TestClient(create_app(url), base_url="http://localhost") as client, connect(url) as db:
        client.post("/api/auth/register", json={
            "username": "evaluation", "password": secrets.token_hex(20)
        }).raise_for_status()
        space = client.get("/api/workspaces").json()[0]["id"]
        endpoint = f"/api/workspaces/{space}/search"
        with db.cursor().copy("COPY notes(workspace_id,title,body) FROM STDIN") as batch:
            for title, body, _ in CASES:
                batch.write_row((space, title, body))
            for i in range(FILLERS):
                topic, other = TOPICS[i % len(TOPICS)], TOPICS[(i // len(TOPICS)) % len(TOPICS)]
                batch.write_row((space, f"Weekly review {i}", f"Discuss {topic}. Next agenda item is {other}."))
        db.commit()
        db.autocommit = True
        started = time.perf_counter()
        while embeddings.process_batch(db):
            pass
        elapsed = time.perf_counter() - started
        db.execute("ANALYZE notes")
        db.execute("ANALYZE passages")
        details = db.execute("""SELECT count(*) AS passages, count(DISTINCT note_id) AS indexed,
                                pg_total_relation_size('passages') AS bytes FROM passages""").fetchone()
        assert details["indexed"] == FILLERS + len(CASES)
        report = {
            "commit": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
            "environment": {"postgres": db.execute("SHOW server_version").fetchone()["server_version"],
                            "scoring": "pgvector" if has_pgvector(db) else "PostgreSQL real[]",
                            "python": platform.python_version(), "os": platform.platform(),
                            "cpu": platform.processor(), "logical_cores": os.cpu_count(),
                            "onnxruntime": onnxruntime.__version__},
            "encoder": MODEL, "revision": REVISION, "threshold": MIN_COSINE, "rrf_k": RRF_K,
            "cost": {"external_inference_charges_usd": 0, "model_bytes": (ROOT / "model.onnx").stat().st_size,
                     "index_seconds_including_model_load": round(elapsed, 3), **details},
            "scope": "TestClient includes session, DB connection and query inference. Excludes browser and network.",
            "concurrency": 1, "warmup_passes": 1, "measured_passes": ROUNDS,
            "positives": len(CASES), "negative_controls": len(NEGATIVES), "modes": {}, "errors": [],
        }
        queries = [(query, title) for title, _, query in CASES] + [(q, None) for q in NEGATIVES]
        times = {mode: [] for mode in MODES}
        judgments = {mode: [] for mode in MODES}
        for run in range(ROUNDS + 1):
            for index, (q, title) in enumerate(queries):
                for step in range(len(MODES)):
                    mode = MODES[(index + step + run) % len(MODES)]
                    started = time.perf_counter()
                    try:
                        response = client.post(endpoint, json={"q": q, "mode": mode, "limit": 5})
                        response.raise_for_status()
                        body = response.json()
                        assert not body.get("indexing")
                        hits = [h["title"] for h in body["hits"]]
                    except Exception as exc:
                        hits = []
                        report["errors"].append({"mode": mode, "run": run, "q": q, "error": type(exc).__name__})
                    if run:
                        times[mode].append(1000 * (time.perf_counter() - started))
                        if run == 1:
                            judgments[mode].append({"q": q, "target": title, "top5": hits,
                                                    "rank": hits.index(title) + 1 if title in hits else None})
        for mode, durations in times.items():
            rankings = judgments[mode]
            ranks = [j["rank"] for j in rankings if j["target"]]
            report["modes"][mode] = {
                "hits_at_5": sum(bool(r) for r in ranks), "top_1": ranks.count(1),
                "mrr_at_5": round(sum(1/r for r in ranks if r) / len(ranks), 4),
                "negative_controls_empty": sum(not j["top5"] for j in rankings if not j["target"]),
                "requests": len(durations), "p50_ms": round(median(durations), 2),
                "p95_ms": round(sorted(durations)[math.ceil(0.95 * len(durations))-1], 2),
                "judgments": rankings,
            }
        return report


if __name__ == "__main__":
    with temporary_database() as url:
        report = evaluate(url)
    print(json.dumps(report, indent=2))
    if report["errors"]:
        raise SystemExit(1)
