"""PostgreSQL-backed document processing for the local application."""
import logging
import subprocess
import sys
from pathlib import Path

import psycopg

from database import connect

log = logging.getLogger(__name__)
PARSER = Path(__file__).with_name("extract_document.py")


def claim(db):
    with db.transaction():
        db.execute("""UPDATE document_jobs SET state='failed',payload=NULL, lease_until=NULL,
                      error='Processing interrupted three times. Upload again.'
                      WHERE state='running' AND lease_until <= now() AND attempts >= 3""")
        return db.execute("""
            UPDATE document_jobs SET state='running', attempts=attempts+1,
                lease_until=now()+interval '60 seconds'
            WHERE id = (
                SELECT id FROM document_jobs WHERE state='queued'
                   OR (state='running' AND lease_until <= now() AND attempts < 3)
                ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1
            ) RETURNING id,attempts,filename,payload
        """).fetchone()


def parse(job):
    kind = "pdf" if job["filename"].lower().endswith(".pdf") else "text"
    try:
        result = subprocess.run([sys.executable, "-I", str(PARSER), kind],
                                input=job["payload"], stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=25)
    except subprocess.TimeoutExpired:
        return None, "Processing timed out. Try a smaller file."
    if result.returncode == 2:
        return None, result.stdout.decode("utf-8")
    if result.returncode:
        return None, "Could not read the file. Check its format and try again."
    return result.stdout.decode("utf-8"), None


def publish(db, claim_row, text, error=None):
    with db.transaction():
        # An expired worker cannot publish after another attempt takes over.
        job = db.execute("""SELECT id, workspace_id, note_id, base_time, filename
                            FROM document_jobs WHERE id=%s AND state='running'
                            AND attempts=%s FOR UPDATE""",
                         (claim_row["id"], claim_row["attempts"])).fetchone()
        if not job:
            return
        note_id = job["note_id"]
        if not error and note_id is not None:
            updated = db.execute("""UPDATE notes SET body=%s,updated_at=clock_timestamp()
                                    WHERE id=%s AND workspace_id=%s AND updated_at=%s
                                    RETURNING id""",
                                 (text, note_id, job["workspace_id"], job["base_time"])).fetchone()
            if not updated:
                error = "This item changed during processing. Reload and try again."
        if error:
            db.execute("""UPDATE document_jobs SET state='failed',payload=NULL,error=%s,lease_until=NULL
                          WHERE id=%s""", (error, job["id"]))
            return
        if note_id is None:
            title = Path(job["filename"]).stem.strip() or "Document"
            note_id = db.execute("""INSERT INTO notes(workspace_id,title,body)
                                    VALUES (%s,%s,%s) RETURNING id""",
                                 (job["workspace_id"], title, text)).fetchone()["id"]
        db.execute("""UPDATE document_jobs SET note_id=%s,state='ready',lease_until=NULL
                      WHERE id=%s""", (note_id, job["id"]))
        db.execute("""INSERT INTO document_heads(note_id,job_id) VALUES (%s,%s)
                      ON CONFLICT(note_id) DO UPDATE SET job_id=excluded.job_id""",
                   (note_id, job["id"]))


def process_one(db):
    job = claim(db)
    if job is None:
        return False
    text, error = parse(job)
    publish(db, job, text, error)
    return True


def work(url, stop, heartbeat):
    while not stop.is_set():
        try:
            with connect(url) as db:
                db.autocommit = True
                while not stop.is_set():
                    processed = process_one(db)
                    heartbeat()
                    if not processed:
                        stop.wait(1.5)
        except (psycopg.Error, OSError) as exc:
            log.warning("Document worker will retry after %s", type(exc).__name__)
            stop.wait(3)
