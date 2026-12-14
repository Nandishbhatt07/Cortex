import os
from pathlib import Path

import psycopg
from dotenv import load_dotenv
from psycopg.rows import dict_row

ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / ".env")


def database_url():
    if not os.getenv("DATABASE_URL"):
        raise RuntimeError("Set DATABASE_URL before starting Cortex. See README.md.")
    return os.environ["DATABASE_URL"]


def connect(url):
    return psycopg.connect(url, row_factory=dict_row, connect_timeout=5)


def migrate(url):
    """Apply each numbered SQL file once, in a single transaction."""
    with connect(url) as db:
        db.execute("SELECT pg_advisory_xact_lock(20261214)")
        db.execute("CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY)")
        applied = {row["name"] for row in db.execute("SELECT name FROM migrations")}
        for path in sorted((ROOT / "migrations").glob("*.sql")):
            if path.name not in applied:
                db.execute(path.read_text(encoding="utf-8"))
                db.execute("INSERT INTO migrations VALUES (%s)", (path.name,))


if __name__ == "__main__":
    migrate(database_url())
