"""Local PostgreSQL archive and restore. Only restore trusted Cortex archives."""
import argparse
import hashlib
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from psycopg.conninfo import conninfo_to_dict

from database import ROOT, connect, database_url


def client(name):
    local = ROOT / ".local" / "pg-tools" / (name + ".exe")
    if os.name == "nt" and local.is_file():
        return str(local)
    result = shutil.which(name)
    if not result:
        raise RuntimeError(f"Install PostgreSQL 17 client tools ({name})")
    return result


def environment(url):
    # Keep passwords out of arguments and avoid inheriting unrelated libpq settings.
    settings = conninfo_to_dict(url)
    required = {"host", "port", "dbname", "user"}
    if not required <= settings.keys() or settings.keys() - required - {"password", "sslmode"}:
        raise ValueError("Supply host, port, dbname, user and optionally password and sslmode")
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("PG")}
    for key, value in settings.items():
        env["PGDATABASE" if key == "dbname" else "PG" + key.upper()] = value
    return {**env, "PGCONNECT_TIMEOUT": "5", "PGCLIENTENCODING": "UTF8"}


def checksum(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def dump(url, path):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.exists():
        raise FileExistsError("Choose a new archive filename")
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        archive = Path(tmp) / "backup.dump"
        subprocess.run([client("pg_dump"), "--no-password", "--format=custom",
                        "--exclude-table-data=public.sessions", "--file", str(archive)],
                       env=environment(url), check=True)
        archive.chmod(0o600)
        digest = checksum(archive)
        os.link(archive, path)  # Publish a complete file without replacing any earlier backup.
    return digest


def restore(url, path, expected):
    if checksum(path) != expected:
        raise ValueError("Backup checksum mismatch")
    env = environment(url)
    with connect(url) as db:
        if db.execute("""SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                         WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
                         AND c.relkind IN ('r','p','v','m','S','f') LIMIT 1""").fetchone():
            raise ValueError("Restore requires an empty database")
    subprocess.run([client("pg_restore"), "--no-password", "--single-transaction",
                    "--no-owner", "--no-privileges", "--dbname", env["PGDATABASE"], str(path)],
                   env=env, check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("save").add_argument("archive", type=Path)
    load = commands.add_parser("restore")
    load.add_argument("archive", type=Path)
    load.add_argument("--sha256", required=True)
    args = parser.parse_args()
    if args.action == "save":
        print(dump(database_url(), args.archive))
    else:
        target = os.environ.get("CORTEX_RESTORE_URL")
        if not target:
            parser.error("Set CORTEX_RESTORE_URL to a fresh database")
        restore(target, args.archive, args.sha256)
        print("Restore committed. Verify the new database before switching over.")
