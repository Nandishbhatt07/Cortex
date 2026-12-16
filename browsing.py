"""Bounded library and journal reads. Workspace access is checked on every request."""
from datetime import date
from typing import Literal

from fastapi import APIRouter, HTTPException
from psycopg.errors import InvalidParameterValue
from pydantic import AwareDatetime, Field, model_validator

from auth import DB, User
from models import Identifier, Input
from permissions import Space, required
from search import KIND, ORDER

router = APIRouter(prefix="/api/workspaces/{workspace_id}")


class Cursor(Input):
    id: Identifier
    updated_at: AwareDatetime | None = None
    title: str | None = Field(default=None, max_length=200)


class Browse(Input):
    kind: Literal["all", "note", "document", "bookmark"] = "all"
    sort: Literal["date", "alpha"] = "date"
    tag: str | None = Field(default=None, min_length=1, max_length=32)
    pinned: bool = False
    limit: int = Field(default=40, ge=1, le=60)
    after: Cursor | None = None
    day: date | None = None
    zone: str = Field(default="UTC", min_length=1, max_length=80)

    @model_validator(mode="after")
    def validate_cursor(self):
        if self.after:
            if ((self.after.title is not None) != (self.sort == "alpha")
                    or (self.after.updated_at is not None) != (self.sort == "date")):
                raise ValueError("Cursor does not match ordering")
        return self


def local_time(db, zone):
    # A transaction-local setting keeps day boundaries correct across DST.
    try:
        db.execute("SELECT set_config('TimeZone', %s, true)", (zone,))
    except InvalidParameterValue as exc:
        raise HTTPException(422, "Choose a valid time zone.") from exc


@router.post("/browse")
def browse(data: Browse, space: Space, db: DB, user: User):
    clauses = ["i.workspace_id=%(space)s", KIND[data.kind]]
    values = dict(space=space, account=user["id"], take=data.limit + 1)
    if data.pinned:
        clauses.append("p.note_id IS NOT NULL")
    if data.tag:
        clauses.append("tags @> ARRAY[%(tag)s]::text[]")
        values["tag"] = data.tag
    if data.day:
        local_time(db, data.zone)
        clauses += ["updated_at >= %(day)s::date", "updated_at < %(day)s::date + 1"]
        values["day"] = data.day
    after = "true"
    if data.after:
        values["id"] = data.after.id
        if data.sort == "alpha":
            after = "(lower(title),id) > (lower(%(title)s),%(id)s)"
            values["title"] = data.after.title
        else:
            after = "(updated_at,id) < (%(stamp)s,%(id)s)"
            values["stamp"] = data.after.updated_at
    # Only allowlisted fragments enter the SQL. The count and rows use one
    # statement snapshot. Never sort, serialize or hydrate all note bodies.
    order = ORDER[data.sort]
    query = f"""
        WITH eligible AS NOT MATERIALIZED (
            SELECT i.*, p.note_id IS NOT NULL AS pinned FROM library_items i
            LEFT JOIN pins p ON p.note_id=i.id AND p.account_id=%(account)s
            WHERE {" AND ".join(clauses)}
        ), page AS MATERIALIZED (
            SELECT * FROM eligible WHERE {after} ORDER BY {order} LIMIT %(take)s
        )
        SELECT (SELECT count(*) FROM eligible) AS total,
               id,workspace_id,title,tags,updated_at,source_url,filename,pinned,
               left(body,360) AS preview
        FROM (SELECT 1) seed LEFT JOIN page ON true ORDER BY {order}
    """
    rows = db.execute(query, values).fetchall()
    total = rows[0]["total"]
    more = len(rows) > data.limit
    items = rows[:data.limit] if rows[0]["id"] is not None else []
    for item in items:
        del item["total"]
    cursor = None
    if more:
        key = "title" if data.sort == "alpha" else "updated_at"
        cursor = {"id": items[-1]["id"], key: items[-1][key]}
    return {"items": items, "total": total, "next": cursor}


class Targets(Input):
    focus: Identifier
    term: str = Field(min_length=1, max_length=220)


def candidates(db, space, focus, term=""):
    required(db.execute("SELECT id FROM notes WHERE workspace_id=%s AND id=%s",
                        (space,focus)).fetchone())
    # Exclude existing outgoing links before limiting the available choices.
    return db.execute("""
        SELECT i.id,i.workspace_id,i.title,i.tags,i.updated_at,i.filename,i.source_url
        FROM library_items i
        WHERE i.workspace_id=%(space)s AND i.id<>%(focus)s
        AND (%(term)s='' OR strpos(lower(i.title), lower(%(term)s))>0 OR '#'||i.id::text=%(term)s)
        AND NOT EXISTS (SELECT FROM item_links l WHERE l.workspace_id=%(space)s
                        AND l.source_id=%(focus)s AND l.target_id=i.id)
        ORDER BY i.updated_at DESC, i.id DESC LIMIT 81
    """,dict(space=space,focus=focus,term=term)).fetchall()


@router.post("/targets")
def targets(data: Targets, space: Space, db: DB):
    return candidates(db,space,data.focus,data.term.strip())


@router.get("/catalog")
def catalog(space: Space, db: DB, focus: Identifier | None = None):
    """The explicit graph uses metadata only. An editor asks for one neighborhood."""
    if focus is None:
        return db.execute("""SELECT id, workspace_id, title, tags, updated_at, filename, source_url
                             FROM library_items WHERE workspace_id=%s
                             ORDER BY updated_at DESC, id DESC""", (space,)).fetchall()
    choices = candidates(db, space, focus)
    neighbors = db.execute("""
        WITH related AS (
            SELECT n.id FROM notes n JOIN notes f ON f.id=%(focus)s AND f.workspace_id=n.workspace_id
            WHERE n.workspace_id=%(space)s AND n.id<>f.id AND n.tags && f.tags
            ORDER BY (SELECT count(*) FROM unnest(n.tags) t WHERE t=ANY(f.tags)) DESC,
                     n.updated_at DESC, n.id DESC LIMIT 4
        ), picked AS (
            SELECT id FROM related
            UNION SELECT target_id FROM item_links WHERE workspace_id=%(space)s AND source_id=%(focus)s
            UNION SELECT source_id FROM item_links WHERE workspace_id=%(space)s AND target_id=%(focus)s
        )
        SELECT id, workspace_id, title, tags, updated_at, filename, source_url FROM library_items
        WHERE workspace_id=%(space)s AND id IN (SELECT id FROM picked)
        ORDER BY updated_at DESC, id DESC
    """,dict(space=space,focus=focus)).fetchall()
    return list({row["id"]:row for row in choices+neighbors}.values())


class Journal(Input):
    today: date
    zone: str = Field(min_length=1, max_length=80)
    selected: date | None = None
    memory: int = Field(default=0, ge=0, le=1_000_000)
    tasks: int = Field(default=0, ge=0, le=1_000_000)
    due: int = Field(default=0, ge=0, le=1_000_000)
    later: int = Field(default=0, ge=0, le=1_000_000)


@router.post("/overview")
def overview(data: Journal, space: Space, db: DB, user: User):
    local_time(db, data.zone)
    args = {**data.model_dump(), "space": space, "account": user["id"],
            "selected": data.selected or data.today}
    return db.execute(OVERVIEW, args).fetchone()


# Project only metadata into the shared working set. Fetch previews after
# limiting each shelf, skip documents when counting Markdown tasks.
OVERVIEW = """
WITH meta AS MATERIALIZED (
    SELECT n.id, n.updated_at, n.updated_at::date AS edited, n.tags,
           n.source_url IS NOT NULL AS bookmark, h.note_id IS NOT NULL AS document,
           p.note_id IS NOT NULL AS pinned, r.review_on
    FROM notes n
    LEFT JOIN document_heads h ON h.note_id=n.id
    LEFT JOIN pins p ON p.note_id=n.id AND p.account_id=%(account)s
    LEFT JOIN reviews r ON r.note_id=n.id AND r.account_id=%(account)s
    WHERE n.workspace_id=%(space)s
), counts AS (
    SELECT count(*) AS total, count(*) FILTER (WHERE document) AS documents,
           count(*) FILTER (WHERE bookmark) AS bookmarks, count(*) FILTER (WHERE pinned) AS pins,
           count(*) FILTER (WHERE review_on <= %(today)s) AS due_count,
           count(*) FILTER (WHERE review_on > %(today)s AND NOT pinned) AS later_count
    FROM meta
), tags AS (
    SELECT tag,count(*) AS n FROM meta CROSS JOIN LATERAL unnest(tags) tag GROUP BY tag
), free AS (
    SELECT id,edited,row_number() OVER (ORDER BY updated_at DESC,id DESC) AS pos
    FROM meta WHERE NOT pinned AND review_on IS NULL
), older AS (
    SELECT * FROM free WHERE pos > 5 AND edited < %(today)s
), tasks AS MATERIALIZED (
    SELECT t.*, m.updated_at FROM meta m JOIN open_tasks t ON t.note_id=m.id
    WHERE NOT m.document AND NOT m.bookmark
), week AS (
    SELECT * FROM meta WHERE edited BETWEEN %(today)s::date - 6 AND %(today)s
), topic AS (
    SELECT tag FROM week CROSS JOIN LATERAL unnest(tags) tag GROUP BY tag
    HAVING count(*) >= 2 ORDER BY count(*) DESC, tag LIMIT 1
), focus AS (
    SELECT w.*, coalesce(t.n,0) AS pending FROM week w
    LEFT JOIN (SELECT note_id,count(*) AS n FROM tasks GROUP BY note_id) t ON t.note_id=w.id
    WHERE NOT EXISTS (SELECT FROM topic) OR (SELECT tag FROM topic) = ANY(w.tags)
), pattern AS (
    SELECT count(*) AS entries, count(DISTINCT edited) AS days, (SELECT tag FROM topic) AS tag,
           coalesce(sum(pending),0)::integer AS pending,
           ARRAY(SELECT n.title FROM focus f JOIN notes n ON n.id=f.id
                 WHERE pending>0 OR NOT EXISTS (SELECT FROM focus WHERE pending>0)
                 ORDER BY f.updated_at DESC,f.id DESC LIMIT 3) AS names
    FROM focus
), picks AS (
    (SELECT id,'recent' AS shelf FROM free WHERE pos <= 5)
    UNION ALL
    (SELECT id,'revisit' FROM older ORDER BY pos LIMIT 1
     OFFSET coalesce((abs(%(today)s::date - date '1970-01-01')::bigint + %(memory)s)
                      %% nullif((SELECT count(*) FROM older),0),0))
    UNION ALL
    (SELECT id,'pinned' FROM meta WHERE pinned AND (review_on IS NULL OR review_on > %(today)s)
     ORDER BY updated_at DESC,id DESC LIMIT 6)
    UNION ALL
    (SELECT id,'due' FROM meta WHERE review_on <= %(today)s
     ORDER BY review_on,updated_at DESC,id DESC LIMIT 10 OFFSET %(due)s)
    UNION ALL
    (SELECT id,'later' FROM meta WHERE review_on > %(today)s AND NOT pinned
     ORDER BY review_on,updated_at DESC,id DESC LIMIT 10 OFFSET %(later)s)
), selected AS (
    SELECT s.shelf,i.id,i.workspace_id,i.title,i.updated_at,i.source_url,i.filename,
           m.pinned,m.review_on, left(i.body,230) AS preview, i.tags
    FROM picks s JOIN meta m USING(id) JOIN library_items i USING(id)
)
SELECT counts.*,
    (SELECT count(*) FROM older) AS older_count,
    (SELECT count(*) FROM tasks) AS task_count,
    (SELECT row_to_json(pattern) FROM pattern) AS pattern,
    ARRAY(SELECT DISTINCT edited FROM meta
          WHERE edited >= date_trunc('week', %(selected)s::timestamp)::date
            AND edited < date_trunc('week', %(selected)s::timestamp)::date + 7) AS activity,
    ARRAY(SELECT json_build_array(tag,n) FROM tags ORDER BY n DESC,tag) AS tags,
    ARRAY(SELECT row_to_json(s) FROM selected s
          ORDER BY CASE WHEN shelf IN ('later','due') THEN review_on END, updated_at DESC,id DESC) AS items,
    ARRAY(SELECT row_to_json(t) FROM tasks t
          ORDER BY updated_at DESC,note_id DESC,line_no LIMIT 10 OFFSET %(tasks)s) AS tasks
FROM counts
"""
