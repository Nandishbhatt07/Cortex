"""Authenticated imports, downloads and version history."""
import hashlib
import re
from pathlib import PurePosixPath
from typing import Annotated
from urllib.parse import quote, unquote

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response

from auth import DB, User
from models import Identifier, Note
from notes import item, read_note
from permissions import Space, Writable, required

router = APIRouter(prefix="/api/workspaces")
jobs = "/{workspace_id}/documents"
versions = item + "/versions"
LIMIT = 5 * 1024 * 1024
STATUS = "id,filename,note_id,state,error,attempts"


async def read_upload(request: Request, x_filename: Annotated[str, Header()]):
    filename = unquote(x_filename).strip()
    suffix = PurePosixPath(filename).suffix.lower()
    if not filename or len(filename) > 180 or re.search(r'[\x00-\x1f\x7f/\\:*?"<>|]', filename):
        raise HTTPException(422, "Use a plain filename of up to 180 characters.")
    if suffix not in {".pdf", ".txt", ".md"}:
        raise HTTPException(415, "Choose a PDF, TXT or Markdown file.")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > LIMIT:
            raise HTTPException(413, "The file exceeds 5 MiB.")
        data.extend(chunk)
    if not data:
        raise HTTPException(422, "The uploaded file is empty.")
    return filename, bytes(data)


@router.post(jobs, status_code=202)
def upload(space: Writable, db: DB, user: User, file: Annotated[tuple, Depends(read_upload)],
           replace: Identifier | None = None):
    filename, data = file
    digest = hashlib.sha256(data).digest()
    base = None
    if replace is not None:
        current = required(db.execute("""
            SELECT n.updated_at,j.digest FROM notes n JOIN document_heads h ON h.note_id=n.id
            JOIN document_jobs j ON j.id=h.job_id WHERE n.workspace_id=%s AND n.id=%s
            FOR UPDATE OF n""", (space, replace)).fetchone())
        if current["digest"] == digest:
            raise HTTPException(409, "That file is already the current version.")
        base = current["updated_at"]
    job = db.execute(f"""
        INSERT INTO document_jobs(workspace_id,filename,digest,payload,note_id,base_time,submitted_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING {STATUS}
    """, (space, filename, digest, data, replace, base, user['id'])).fetchone()
    if job:
        return job
    # A repeat submission of the same bytes reuses the first import.
    existing = db.execute(f"""SELECT {STATUS} FROM document_jobs
        WHERE workspace_id=%s AND digest=%s AND state <> 'failed'
        AND base_time IS NOT DISTINCT FROM %s::timestamptz
        AND (base_time IS NULL OR note_id=%s)""", (space, digest, base, replace)).fetchone()
    if not existing:
        raise HTTPException(409, "The previous upload changed. Please retry.")
    return existing


@router.get(jobs)
def recent_jobs(space: Space, db: DB):
    return db.execute(f"""SELECT {STATUS} FROM document_jobs
                          WHERE workspace_id=%s ORDER BY id DESC LIMIT 10""",
                      (space,)).fetchall()


@router.get(jobs + "/{job_id}")
def job_status(job_id: Identifier, space: Space, db: DB):
    return required(db.execute(f"""SELECT {STATUS} FROM document_jobs
                                   WHERE id=%s AND workspace_id=%s""",
                               (job_id, space)).fetchone())


@router.get(item + "/file")
def download(note_id: Identifier, space: Space, db: DB, version: Identifier | None = None):
    if version is None:
        source = "SELECT job_id FROM document_heads WHERE note_id=%s"
        args = (note_id,)
    else:
        source = "SELECT job_id FROM note_versions WHERE note_id=%s AND id=%s"
        args = (note_id, version)
    row = required(db.execute(f"""
        SELECT filename,payload FROM document_jobs
        WHERE id=({source}) AND workspace_id=%s AND note_id=%s AND state='ready'
    """, (*args, space, note_id)).fetchone())
    return Response(row["payload"], media_type="application/octet-stream", headers={
        "Content-Disposition": "attachment; filename*=UTF-8''" + quote(row["filename"], safe="")
    })


@router.get(versions)
def history(note_id: Identifier, space: Space, db: DB):
    required(db.execute("SELECT id FROM notes WHERE id=%s AND workspace_id=%s",
                        (note_id, space)).fetchone())
    return db.execute("""
        SELECT v.id,v.title,v.updated_at,j.filename FROM note_versions v
        LEFT JOIN document_jobs j ON j.id=v.job_id WHERE v.note_id=%s ORDER BY v.id DESC
    """, (note_id,)).fetchall()


@router.get(versions + "/{version}")
def snapshot(note_id: Identifier, version: Identifier, space: Space, db: DB):
    return required(db.execute("""
        SELECT v.id,v.title,v.updated_at,v.tags,v.body,v.source_url,j.filename
        FROM note_versions v JOIN notes n ON v.note_id=n.id
        LEFT JOIN document_jobs j ON j.id=v.job_id
        WHERE n.workspace_id=%s AND n.id=%s AND v.id=%s
    """, (space, note_id, version)).fetchone())


@router.post(versions + "/{version}/restore")
def restore(note_id: Identifier, version: Identifier, space: Writable, db: DB) -> Note:
    restored = required(db.execute("""
        UPDATE notes n SET title=v.title,body=v.body,tags=v.tags,source_url=v.source_url,
                           updated_at=clock_timestamp()
        FROM note_versions v WHERE v.note_id=n.id AND v.id=%s AND n.workspace_id=%s AND n.id=%s
        RETURNING v.job_id
    """, (version, space, note_id)).fetchone())
    if restored["job_id"] is not None:
        db.execute("UPDATE document_heads SET job_id=%s WHERE note_id=%s",
                   (restored["job_id"], note_id))
    return read_note(note_id, space, db)
