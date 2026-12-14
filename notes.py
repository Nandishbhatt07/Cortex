from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response

from auth import DB, User
from models import Identifier, Note, NoteInput, WorkspaceInput

router = APIRouter(prefix="/api/workspaces")


def required(row):
    if not row:
        raise HTTPException(404, "Item or workspace not found.")
    return row


@router.get("")
def list_spaces(db: DB, user: User):
    return db.execute("SELECT id,name FROM workspaces WHERE owner_id=%s ORDER BY id",
                      (user["id"],)).fetchall()


@router.post("", status_code=201)
def create_space(data: WorkspaceInput, db: DB, user: User):
    row = db.execute(
        """INSERT INTO workspaces (owner_id,name) VALUES (%s,%s)
           ON CONFLICT DO NOTHING RETURNING id,name""", (user["id"], data.name)
    ).fetchone()
    if not row:
        raise HTTPException(409, "You already have a workspace with that name.")
    return row


def owned_workspace(workspace_id: Identifier, user: User, db: DB):
    row = db.execute("SELECT id FROM workspaces WHERE id=%s AND owner_id=%s",
                     (workspace_id, user["id"])).fetchone()
    return required(row)["id"]


Space = Annotated[int, Depends(owned_workspace, scope="function")]
collection = "/{workspace_id}/notes"
item = collection + "/{note_id}"


@router.get(collection)
def list_notes(space: Space, db: DB) -> list[Note]:
    return db.execute(
        "SELECT * FROM library_items WHERE workspace_id=%s ORDER BY updated_at DESC, id DESC",
        (space,),
    ).fetchall()


@router.post(collection, status_code=201)
def create_note(data: NoteInput, space: Space, response: Response, db: DB) -> Note:
    row = db.execute(
        """INSERT INTO notes (workspace_id,title,body,tags,source_url)
           VALUES (%s,%s,%s,%s,%s) RETURNING *""", (space, *data.params())
    ).fetchone()
    response.headers["Location"] = f"/api/workspaces/{space}/notes/{row['id']}"
    return row


@router.get(item)
def read_note(note_id: Identifier, space: Space, db: DB) -> Note:
    return required(db.execute("SELECT * FROM library_items WHERE id=%s AND workspace_id=%s",
                               (note_id, space)).fetchone())


@router.put(item)
def update_note(note_id: Identifier, data: NoteInput, space: Space, db: DB) -> Note:
    if data.source_url and db.execute(
        "SELECT 1 FROM library_items WHERE id=%s AND workspace_id=%s AND filename IS NOT NULL",
        (note_id, space),
    ).fetchone():
        raise HTTPException(422, "A document cannot be converted to a bookmark.")
    required(db.execute(
        """UPDATE notes SET title=%s,body=%s,tags=%s,source_url=%s,updated_at=clock_timestamp()
           WHERE id=%s AND workspace_id=%s RETURNING id""",
        (*data.params(), note_id, space),
    ).fetchone())
    return read_note(note_id, space, db)


@router.delete(item, status_code=204)
def delete_note(note_id: Identifier, space: Space, db: DB):
    required(db.execute("DELETE FROM notes WHERE id=%s AND workspace_id=%s RETURNING id",
                        (note_id, space)).fetchone())
