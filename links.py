"""Workspace-scoped directed links and reviewed browser captures."""
from fastapi import APIRouter, HTTPException, Response
from pydantic import HttpUrl

from auth import DB
from models import Identifier, NoteInput
from notes import create_note, item
from permissions import Space, Writable

router = APIRouter(prefix="/api/workspaces")
edge = item + "/links/{target_id}"


@router.get("/{workspace_id}/links")
def list_links(space: Space, db: DB):
    return db.execute("""SELECT source_id, target_id FROM item_links
                         WHERE workspace_id=%s ORDER BY source_id, target_id""",
                      (space,)).fetchall()


@router.put(edge, status_code=204)
def link(note_id: Identifier, target_id: Identifier, space: Writable, db: DB):
    if note_id == target_id:
        raise HTTPException(422, "Choose a different item.")
    # Lock both endpoints through insertion to serialize against concurrent deletion.
    rows = db.execute("""SELECT id FROM notes WHERE workspace_id=%s AND id IN (%s,%s)
                         ORDER BY id FOR KEY SHARE""", (space, note_id, target_id)).fetchall()
    if len(rows) != 2:
        raise HTTPException(404, "Item or workspace not found. Refresh your library.")
    db.execute("""INSERT INTO item_links(workspace_id,source_id,target_id)
                  VALUES (%s,%s,%s) ON CONFLICT DO NOTHING""", (space, note_id, target_id))


@router.delete(edge, status_code=204)
def unlink(note_id: Identifier, target_id: Identifier, space: Writable, db: DB):
    db.execute("""DELETE FROM item_links
                  WHERE workspace_id=%s AND source_id=%s AND target_id=%s""",
               (space, note_id, target_id))


class Capture(NoteInput):
    source_url: HttpUrl


@router.post("/{workspace_id}/captures", status_code=201)
def capture(data: Capture, space: Writable, response: Response, db: DB):
    # Serialize capture requests for this workspace without restricting ordinary bookmarks.
    db.execute("SELECT id FROM workspaces WHERE id=%s FOR UPDATE", (space,))
    existing = db.execute("""SELECT id, title FROM notes WHERE workspace_id=%s AND source_url=%s
                             ORDER BY id LIMIT 1""", (space, str(data.source_url))).fetchone()
    if existing:
        response.status_code = 200
        return {**existing, "created": False}
    saved = create_note(data, space, response, db)
    return {"id": saved["id"], "title": saved["title"], "created": True}
