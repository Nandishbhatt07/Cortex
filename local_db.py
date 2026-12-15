"""Start or stop the optional portable PostgreSQL server on Windows."""
import os
import secrets
import subprocess
import sys
from pathlib import Path

import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parent
LOCAL = ROOT / ".local"
BIN = LOCAL / "node_modules/@embedded-postgres/windows-x64/native/bin"
DATA = LOCAL / "data"
PORT = int(os.environ.get("CORTEX_PG_PORT", "55432"))
if not 1024 <= PORT <= 65535:
    raise ValueError("Invalid local PostgreSQL port")


def control(*args):
    return subprocess.run([BIN / "pg_ctl.exe", "-D", DATA, *args], check=False)


def start():
    if not (BIN / "initdb.exe").exists():
        sys.exit("Install the portable PostgreSQL package first. See README.md.")
    admin = LOCAL / "admin.txt"
    config = ROOT / ".env"
    if not (DATA / "PG_VERSION").exists():
        if config.exists():
            sys.exit("Existing .env detected. Keep it separate from the portable setup.")
        if not admin.exists():
            admin.write_text(secrets.token_hex(32), encoding="ascii")
        subprocess.run([
            BIN / "initdb.exe", "-D", DATA, "-U", "postgres",
            "--auth=scram-sha-256", "--encoding=UTF8", "--locale=C",
            f"--pwfile={admin}",
        ], check=True)
    if control("status").returncode:
        control("-l", LOCAL / "server.log", "-o", f"-h 127.0.0.1 -p {PORT}", "-w", "start").check_returncode()
    if not config.exists():
        password = secrets.token_hex(32)
        with psycopg.connect(host="127.0.0.1", port=PORT, dbname="postgres",
                             user="postgres", password=admin.read_text(), autocommit=True) as db:
            db.execute(sql.SQL("CREATE ROLE cortex LOGIN PASSWORD {}").format(sql.Literal(password)))
            db.execute("CREATE DATABASE cortex OWNER cortex")
        with config.open("x", encoding="ascii") as out:
            out.write(f"DATABASE_URL=postgresql://cortex:{password}@127.0.0.1:{PORT}/cortex\n")
    print(f"Portable PostgreSQL ready on 127.0.0.1:{PORT}")


if __name__ == "__main__":
    if sys.argv[1:] == ["stop"]:
        control("-w", "stop").check_returncode()
    elif len(sys.argv) == 1:
        start()
    else:
        sys.exit("Usage: python local_db.py [stop]")
