"""Retrieve bounded evidence across a server-selected set of workspaces."""
import re
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, ValidationError

import reason_model
from answers import Citation, Section, fingerprint, suspicious, verify_sources
from auth import DB, account
from models import Input
from permissions import Space, access
from search import SearchInput, ranked_rows

router = APIRouter(prefix="/api/workspaces")


class Prompt(Input):
    question: str = Field(min_length=1, max_length=1800, pattern=r"\S")
    scope: Literal["workspace", "owned"] = "workspace"


class Memory(Citation):
    workspace_id: int
    workspace: str
    number: int


class Reflection(BaseModel):
    question: str
    indexing: int
    memories: list[Memory]
    answer: str = ""
    sources: list[int] = Field(default_factory=list)


class Draft(Input):
    answer: str = Field(max_length=2400)
    sources: list[int] = Field(max_length=12)


# Preserve attribution for exact quantities that appear in just one input.
# A matching detail identifies a passage to review. It cannot prove a conclusion.
DETAIL = re.compile(
    r"(?<![\w.:/-])(?:\d{4}-\d{2}-\d{2}|(?:1[0-2]|0?[1-9])(?::[0-5]\d)?\s*[ap]\.?m"
    r"|(?:[01]?\d|2[0-3]):[0-5]\d|\d+(?:\.\d+)?\s*(?:%|kg|km|cm|mg|ml|GB|MB|hours?|minutes?))(?!\w)",
    re.IGNORECASE,
)


def details(text):
    return {re.sub(r"\s+", "", m.group().casefold()).replace("a.m", "am").replace("p.m", "pm")
            for m in DETAIL.finditer(text)}


def attribute(draft, memories):
    sources = list(dict.fromkeys(draft.sources))
    wanted = details(draft.answer)
    if wanted:
        matches = {m.number: details(m.quote) & wanted for m in memories}
        for number, found in matches.items():
            if number in sources:
                continue
            if any(sum(term in values for values in matches.values()) == 1 for term in found):
                sources.append(number)
    return sources


def retrieve(db, spaces, question, prior=""):
    # Interleave distant parts of long questions, then fill spare slots with
    # recent writing for open-ended prompts with little lexical overlap.
    queries = [question[i:i+256].strip() for i in range(0, len(question), 256)]
    if len(queries) > 3:
        queries = [queries[0], queries[len(queries)//2], queries[-1]]
    if prior:
        queries.append(prior[:256])
    ranks = []
    ids = list(spaces)
    pending = 0
    for text in filter(None, queries):
        rows, pending = ranked_rows(ids, SearchInput(q=text, mode="hybrid"), db)
        ranks.append(rows[:12])
    candidates = [rows[i] for i in range(12) for rows in ranks if i < len(rows)]
    if len({row["id"] for row in candidates}) < 12:
        candidates.extend(db.execute("""
            SELECT *, left(body, 650) AS excerpt FROM library_items
            WHERE workspace_id=ANY(%s) AND body <> ''
            ORDER BY updated_at DESC, id DESC LIMIT 12
        """, (ids,)).fetchall())
    memories = []
    seen = set()
    remaining = 7900
    for row in candidates:
        if (row["id"] in seen or suspicious(row["title"]) or suspicious(row["body"])
                or not row["excerpt"] or row["excerpt"] not in row["body"]):
            continue
        title = row["title"]
        quote = row["excerpt"][:min(650, remaining - len(title))].strip()
        if not quote:
            continue
        seen.add(row["id"])
        memories.append(Memory(
            workspace_id=row["workspace_id"], workspace=spaces[row["workspace_id"]],
            number=len(memories)+1, note_id=row["id"], title=title, quote=quote,
            at=row["updated_at"], fingerprint=fingerprint(row),
        ))
        remaining -= len(title) + len(quote)
        if len(memories) == 12 or remaining < 320:
            break
    return memories, pending


@router.post("/{workspace_id}/reflect")
def reflect(data: Prompt, request: Request, space: Space, db: DB) -> Reflection:
    return synthesize(data, request, space, db)


def synthesize(data, request, space, db, *, history=None):
    user = account(request, db)
    if data.scope == "owned":
        # Scope never comes from a list of IDs supplied by the browser.
        rows = db.execute("SELECT id, name FROM workspaces WHERE owner_id=%s", (user["id"],))
    else:
        rows = db.execute("SELECT id, name FROM workspaces WHERE id=%s", (space,))
    spaces = {row["id"]: row["name"] for row in rows}
    question = " ".join(data.question.split())
    result = Reflection(question=question, indexing=0, memories=[])
    if suspicious(question) or not spaces:
        return result
    prior = history[-1]["user"] if history else ""
    memories, result.indexing = retrieve(db, spaces, question, prior)
    if not memories:
        return result
    db.commit()
    payload = [{"number": m.number, "updated": m.at.date().isoformat(),
                "title": m.title, "text": m.quote} for m in memories]
    raw = (reason_model.generate(question, payload, history=history)
           if history else reason_model.generate(question, payload))
    # Even an uncited passage may influence generated prose. Verify every input.
    current = account(request, db)
    if current["id"] != user["id"]:
        raise HTTPException(401, "Session changed.")
    access(space, current, db)
    for wid in sorted({m.workspace_id for m in memories}):
        _, role = access(wid, current, db)
        if data.scope == "owned" and role != "owner":
            raise HTTPException(404, "Workspace no longer available.")
        section = Section(question=question, findings=[],
                          passages=[m for m in memories if m.workspace_id == wid])
        verify_sources(db, wid, [section], current_only=True)
    result.memories = memories
    try:
        draft = Draft.model_validate(raw, strict=True)
    except ValidationError:
        raise HTTPException(502, "Invalid reflection. Please try again.") from None
    if draft.sources and draft.answer.strip():
        if any(i < 1 or i > len(memories) for i in draft.sources):
            raise HTTPException(502, "The model cited an unknown memory. Try again.")
        result.sources = attribute(draft, memories)
        result.answer = draft.answer.strip()
    return result
