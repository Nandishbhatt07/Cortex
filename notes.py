from fastapi import APIRouter, HTTPException, Response

from auth import DB, User
from permissions import Space, Writable, required
from models import Identifier, Note, NoteInput, WorkspaceInput

router = APIRouter(prefix="/api/workspaces")


@router.get("")
def list_spaces(db: DB, user: User):
    return db.execute("""
        SELECT w.id, w.name, a.username AS owner,
               CASE WHEN w.owner_id=%s THEN 'owner' ELSE m.role END AS role
        FROM workspaces w JOIN accounts a ON a.id=w.owner_id
        LEFT JOIN workspace_memberships m ON m.workspace_id=w.id AND m.account_id=%s
        WHERE w.owner_id=%s OR m.accepted_at IS NOT NULL
        ORDER BY (w.owner_id=%s) DESC, w.id
    """, (user["id"],) * 4).fetchall()


@router.post("", status_code=201)
def create_space(data: WorkspaceInput, db: DB, user: User):
    row = db.execute(
        """INSERT INTO workspaces (owner_id,name) VALUES (%s,%s)
           ON CONFLICT DO NOTHING RETURNING id,name""", (user["id"], data.name)
    ).fetchone()
    if not row:
        raise HTTPException(409, "You already have a workspace with that name.")
    return {**row, "role": "owner", "owner": user["username"]}


collection = "/{workspace_id}/notes"
item = collection + "/{note_id}"


@router.get(collection)
def list_notes(space: Space, db: DB) -> list[Note]:
    return db.execute(
        "SELECT * FROM library_items WHERE workspace_id=%s ORDER BY updated_at DESC, id DESC",
        (space,),
    ).fetchall()


@router.post(collection, status_code=201)
def create_note(data: NoteInput, space: Writable, response: Response, db: DB) -> Note:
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
def update_note(note_id: Identifier, data: NoteInput, space: Writable, db: DB) -> Note:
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
def delete_note(note_id: Identifier, space: Writable, db: DB):
    required(db.execute("DELETE FROM notes WHERE id=%s AND workspace_id=%s RETURNING id",
                        (note_id, space)).fetchone())
