"""Lexical, semantic and hybrid search over a single authorized workspace."""
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator

import embeddings
from auth import DB, User
from models import Input, Note
from permissions import Space

router = APIRouter(prefix="/api/workspaces")


class SearchInput(Input):
    q: str = Field(min_length=1, max_length=256)
    mode: Literal["keyword", "semantic", "hybrid"] = "keyword"
    kind: Literal["all", "note", "bookmark", "document"] = "all"
    tag: str | None = Field(default=None, max_length=32)
    sort: Literal["relevance", "date", "alpha"] = "relevance"
    limit: int = Field(default=12, ge=1, le=30)
    offset: int = Field(default=0, ge=0, le=1_000_000)

    @field_validator("q", "tag")
    @classmethod
    def clean(cls, value, info):
        if value is None:
            return None
        if not value.strip():
            raise ValueError("Enter a nonblank value")
        if info.field_name == "tag":
            return " ".join(value.casefold().split())
        return value.strip()


class Hit(Note):
    pinned: bool = False
    score: float
    excerpt: str
    matched_by: Literal["keyword", "semantic", "both"] = "keyword"


class Results(BaseModel):
    hits: list[Hit]
    has_more: bool
    indexing: int = 0


# Only fixed SQL fragments are interpolated. All user text is bound separately.
ORDER = {
    "relevance": "score DESC, updated_at DESC, id DESC",
    "date": "updated_at DESC, id DESC",
    "alpha": "lower(title), id",
}
KIND = {
    "all": "true",
    "note": "source_url IS NULL AND filename IS NULL",
    "bookmark": "source_url IS NOT NULL",
    "document": "filename IS NOT NULL",
}


LEXICAL_SCORE = """ts_rank_cd(ARRAY[0.05, 0.15, 0.55, 1.0]::real[],
                        library_vector(title, tags, body, source_url), q, 32)"""
LEXICAL_MATCH = """numnode(q) > 0 AND querytree(q) <> 'T'
              AND library_vector(title, tags, body, source_url) @@ q"""


def statement(space, data):
    order = ORDER[data.sort]
    kind = KIND[data.kind]
    tag = "AND %s = ANY(tags)" if data.tag else ""
    # D through A: a URL token, body text, a curated tag, then the title.
    # Two incidental body mentions should not outrank a single explicit tag.
    query = f"""
        WITH terms AS (SELECT websearch_to_tsquery('english', %s) AS q),
        page AS MATERIALIZED (
            SELECT n.*, {LEXICAL_SCORE} AS score
            FROM library_items n CROSS JOIN terms
            WHERE workspace_id = %s AND {kind} {tag}
              AND {LEXICAL_MATCH}
            ORDER BY {order}
            LIMIT %s OFFSET %s
        )
        SELECT page.*, ts_headline('english', body, q,
            'StartSel="", StopSel="", MaxFragments=1, MinWords=8, MaxWords=26') AS excerpt
        FROM page CROSS JOIN terms
        ORDER BY {order}
    """
    params = [data.q, space]
    if data.tag:
        params.append(data.tag)
    return query, [*params, data.limit + 1, data.offset]


# Scores across these two systems have different scales. Use ranks for fusion.
MIN_COSINE = 0.28
RRF_K = 60


def has_pgvector(db):
    return db.execute("""SELECT EXISTS (
        SELECT FROM pg_extension e JOIN pg_namespace ns ON e.extnamespace=ns.oid
        WHERE e.extname='vector' AND ns.nspname='public'
    ) AS enabled""").fetchone()["enabled"]


def cosine_sql(native):
    # Both operands are normalized on encoding. Portable PostgreSQL computes
    # the dot product directly. pgvector evaluates cosine distance in native code.
    return (
        "1 - (p.embedding::public.vector OPERATOR(public.<=>) terms.v::public.vector)"
        if native else
        "(SELECT sum(a::double precision*b) FROM unnest(p.embedding,terms.v) AS elem(a,b))"
    )


def ranked_statement(space, data, vector, native, *, include_similarity=False, note_id=None):
    similarity = cosine_sql(native)
    scope = "AND id=%s" if note_id is not None else ""
    tag = "AND %s = ANY(tags)" if data.tag else ""
    order = ORDER[data.sort]
    hybrid = data.mode == "hybrid"
    score = (f"coalesce(1.0/({RRF_K}+w.rank),0) + coalesce(1.0/({RRF_K}+s.rank),0)"
             if hybrid else "s.similarity")
    query = f"""
        WITH terms AS (SELECT websearch_to_tsquery('english', %s) AS q, %s::real[] AS v),
        eligible AS NOT MATERIALIZED (
            SELECT * FROM library_items WHERE workspace_id=ANY(%s) AND {KIND[data.kind]} {tag} {scope}
        ), distances AS MATERIALIZED (
            SELECT n.id, p.position, {similarity} AS similarity
            FROM eligible n JOIN passages p ON p.note_id=n.id CROSS JOIN terms
        ), best AS (
            SELECT DISTINCT ON (id) id, position, similarity FROM distances
            WHERE similarity >= %s ORDER BY id, similarity DESC, position
        ), semantic AS (
            SELECT *, row_number() OVER (ORDER BY similarity DESC,id DESC) AS rank FROM best
        ), words AS (
            SELECT id, row_number() OVER (
                ORDER BY {LEXICAL_SCORE} DESC, updated_at DESC, id DESC
            ) AS rank
            FROM eligible CROSS JOIN terms WHERE %s AND {LEXICAL_MATCH}
        ), combined AS (
            SELECT coalesce(s.id,w.id) AS id, s.position, s.similarity, {score} AS score,
                   CASE WHEN w.id IS NULL THEN 'semantic'
                        WHEN s.id IS NULL THEN 'keyword' ELSE 'both' END AS matched_by
            FROM semantic s FULL JOIN words w ON w.id=s.id
        ), page AS MATERIALIZED (
            SELECT n.*, c.score, c.matched_by, c.position, c.similarity FROM combined c
            JOIN eligible n USING (id) ORDER BY {order} LIMIT %s OFFSET %s
        )
        SELECT page.id, page.workspace_id, page.title, page.body, page.tags,
               page.source_url, page.filename, page.updated_at, page.score, page.matched_by,
               {"page.similarity," if include_similarity else ""}
               CASE WHEN page.position IS NOT NULL THEN p.content
                        ELSE ts_headline('english',body,q,
                        'StartSel="", StopSel="", MaxFragments=1, MinWords=8, MaxWords=26')
                        END AS excerpt
        FROM page LEFT JOIN passages p ON p.note_id=page.id AND p.position=page.position
        CROSS JOIN terms ORDER BY {order}
    """
    params = [data.q, vector, [space] if isinstance(space, int) else space]
    if data.tag:
        params.append(data.tag)
    if note_id is not None:
        params.append(note_id)
    return query, [*params, MIN_COSINE, hybrid, data.limit + 1, data.offset]


@router.post("/{workspace_id}/search", response_model_exclude_unset=True)
def search(data: SearchInput, space: Space, db: DB, user: User) -> Results:
    if data.mode == "keyword":
        rows = db.execute(*statement(space, data)).fetchall()
        pending = 0
    else:
        rows, pending = ranked_rows(space, data, db)
    hits = rows[:data.limit]
    if hits:
        pins = {p["note_id"] for p in db.execute(
            "SELECT note_id FROM pins WHERE account_id=%s AND note_id=ANY(%s)",
            (user["id"], [r["id"] for r in hits]))}
        for row in hits:
            if row["id"] in pins:
                row["pinned"] = True
    if data.mode == "keyword":
        return Results(hits=hits, has_more=len(rows) > data.limit)
    return Results(hits=hits, has_more=len(rows) > data.limit, indexing=pending)


def ranked_rows(space, data, db, *, include_similarity=False, note_id=None):
    try:
        vector = embeddings.encoder().query(data.q)
    except embeddings.ModelUnavailable as exc:
        raise HTTPException(503, "Local model unavailable. Use Keyword or run python model_files.py.") from exc
    pending = db.execute("""SELECT count(*) AS n FROM embedding_queue e
                            JOIN notes n ON e.note_id=n.id WHERE n.workspace_id=ANY(%s)""",
                         ([space] if isinstance(space, int) else space,)).fetchone()["n"]
    sql, params = ranked_statement(space, data, vector, has_pgvector(db),
                                   include_similarity=include_similarity, note_id=note_id)
    return db.execute(sql, params).fetchall(), pending
