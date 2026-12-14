"""Lexical search over a single authorized workspace."""
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field, field_validator

from auth import DB
from models import Input, Note
from permissions import Space

router = APIRouter(prefix="/api/workspaces")


class SearchInput(Input):
    q: str = Field(min_length=1, max_length=256)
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
    score: float
    excerpt: str


class Results(BaseModel):
    hits: list[Hit]
    has_more: bool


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


def statement(space, data):
    order = ORDER[data.sort]
    kind = KIND[data.kind]
    tag = "AND %s = ANY(tags)" if data.tag else ""
    # D through A: a URL token, body text, a curated tag, then the title.
    # Two incidental body mentions should not outrank a single explicit tag.
    query = f"""
        WITH terms AS (SELECT websearch_to_tsquery('english', %s) AS q),
        page AS MATERIALIZED (
            SELECT n.*, ts_rank_cd(ARRAY[0.05, 0.15, 0.55, 1.0]::real[],
                        library_vector(title, tags, body, source_url), q, 32) AS score
            FROM library_items n CROSS JOIN terms
            WHERE workspace_id = %s AND {kind} {tag}
              AND numnode(q) > 0 AND querytree(q) <> 'T'
              AND library_vector(title, tags, body, source_url) @@ q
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


@router.post("/{workspace_id}/search")
def search(data: SearchInput, space: Space, db: DB) -> Results:
    rows = db.execute(*statement(space, data)).fetchall()
    return Results(hits=rows[:data.limit], has_more=len(rows) > data.limit)
