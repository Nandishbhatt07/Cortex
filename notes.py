from fastapi import APIRouter, Header, HTTPException, Query, Response
from pydantic import AwareDatetime

from memory import ListedNote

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


@router.get(collection, response_model_exclude_unset=True)
def list_notes(space: Space, db: DB, user: User, response: Response,
               limit: int = Query(40, ge=1, le=100),
               offset: int = Query(0, ge=0, le=1_000_000)) -> list[ListedNote]:
    rows = db.execute("""SELECT i.*,r.review_on,p.note_id IS NOT NULL AS pinned
                         FROM library_items i
                         LEFT JOIN pins p ON p.note_id=i.id AND p.account_id=%s
                         LEFT JOIN reviews r ON r.note_id=i.id AND r.account_id=%s
                         WHERE i.workspace_id=%s ORDER BY i.updated_at DESC, i.id DESC
                         LIMIT %s OFFSET %s""",
                      (user["id"], user["id"], space, limit+1, offset)).fetchall()
    response.headers["X-Has-More"] = "true" if len(rows) > limit else "false"
    rows = rows[:limit]
    for row in rows:
        if not row["pinned"]:
            del row["pinned"]
        if row["review_on"] is None:
            del row["review_on"]
    return rows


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


def check_revision(db, space, note_id, expected):
    if expected is None:
        return
    current = required(db.execute("""SELECT updated_at FROM notes
                                     WHERE workspace_id=%s AND id=%s FOR UPDATE""",
                                  (space, note_id)).fetchone())
    if current["updated_at"] != expected:
        raise HTTPException(409, "This item changed. Copy your draft and reload to see the latest version.")


@router.put(item)
def update_note(note_id: Identifier, data: NoteInput, space: Writable, db: DB,
                x_cortex_revision: AwareDatetime | None = Header(None)) -> Note:
    check_revision(db, space, note_id, x_cortex_revision)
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
def delete_note(note_id: Identifier, space: Writable, db: DB,
                x_cortex_revision: AwareDatetime | None = Header(None)):
    check_revision(db, space, note_id, x_cortex_revision)
    required(db.execute("DELETE FROM notes WHERE id=%s AND workspace_id=%s RETURNING id",
                        (note_id, space)).fetchone())
