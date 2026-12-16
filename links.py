"""Workspace-scoped directed links and reviewed browser captures."""
import numpy as np
from fastapi import APIRouter, HTTPException, Response
from pydantic import HttpUrl

from auth import DB
from models import Identifier, NoteInput
from notes import create_note, item
from permissions import Space, Writable, required
from search import cosine_sql, has_pgvector

router = APIRouter(prefix="/api/workspaces")
edge = item + "/links/{target_id}"


@router.get("/{workspace_id}/links")
def list_links(space: Space, db: DB, focus: Identifier | None = None):
    if focus is not None:
        return db.execute("""SELECT source_id,target_id FROM item_links
                             WHERE workspace_id=%s AND (source_id=%s OR target_id=%s)
                             ORDER BY source_id,target_id""", (space,focus,focus)).fetchall()
    return db.execute("""SELECT source_id, target_id FROM item_links
                         WHERE workspace_id=%s ORDER BY source_id, target_id""",
                      (space,)).fetchall()


@router.get(item + "/suggestions")
def suggestions(note_id: Identifier, space: Space, db: DB):
    """Compare the focus item's mean direction to each candidate's closest passage."""
    required(db.execute("""SELECT id FROM notes WHERE workspace_id=%s AND id=%s FOR SHARE""",
                        (space, note_id)).fetchone())
    vectors = db.execute("""SELECT embedding FROM passages WHERE note_id=%s ORDER BY position""",
                         (note_id,)).fetchall()
    if not vectors:
        return {"items": [], "indexing": True}

    # Aggregate once to avoid comparing every source passage to every target passage.
    mean = np.mean([row["embedding"] for row in vectors], axis=0)
    norm = np.linalg.norm(mean)
    if not np.isfinite(norm) or norm < 1e-8:
        return {"items": [], "indexing": False}
    similarity = cosine_sql(has_pgvector(db))
    rows = db.execute(f"""
        WITH terms AS (SELECT %s::real[] AS v),
        linked AS (
            SELECT target_id AS id FROM item_links WHERE workspace_id=%s AND source_id=%s
            UNION ALL
            SELECT source_id AS id FROM item_links WHERE workspace_id=%s AND target_id=%s
        ), scored AS MATERIALIZED (
            SELECT n.id, p.position, {similarity} AS score
            FROM notes n JOIN passages p ON p.note_id=n.id CROSS JOIN terms
            WHERE n.workspace_id=%s AND n.id<>%s
              AND NOT EXISTS (SELECT FROM linked WHERE linked.id=n.id)
        ), best AS (
            SELECT DISTINCT ON (id) id, position, score FROM scored
            WHERE score >= 0.36 ORDER BY id, score DESC, position
        )
        SELECT best.id, left(p.content, 240) AS excerpt
        FROM best JOIN passages p ON p.note_id=best.id AND p.position=best.position
        ORDER BY best.score DESC, best.id LIMIT 3
    """, ((mean / norm).tolist(), space, note_id, space, note_id, space, note_id)).fetchall()
    return {"items": rows, "indexing": False}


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
