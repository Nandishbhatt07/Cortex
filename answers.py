"""Compare independently verified answer spans across workspace revisions."""
import hashlib
import json
import re
import time
import unicodedata
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import AwareDatetime, BaseModel, Field, field_validator

import answer_model
from auth import DB, account
from models import Identifier, Input
from permissions import Space, access
from search import SearchInput, ranked_rows

router = APIRouter(prefix="/api/workspaces")


class Question(Input):
    question: str = Field(min_length=1, max_length=256)

    @field_validator("question")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("Enter a question")
        value = " ".join(value.split())
        if len(split_questions(value)) > 2:
            raise ValueError("Ask at most two questions")
        return value


def split_questions(value):
    return re.split(r"(?<=\?)\s+", value)


class Citation(BaseModel):
    note_id: int
    title: str
    at: AwareDatetime
    fingerprint: str
    quote: str


class Finding(BaseModel):
    answer: str
    citation: Citation


class Section(BaseModel):
    question: str
    findings: list[Finding]


class Answer(BaseModel):
    status: Literal["answered", "insufficient"]
    indexing: int
    sections: list[Section]
    # Keep the leading result available to older single-answer clients.
    answer: str | None = None
    citation: Citation | None = None


class Evidence(BaseModel):
    title: str
    body: str
    filename: str | None
    updated_at: AwareDatetime
    archived: bool


def fingerprint(row):
    content = [row[key] for key in ("title", "body", "tags", "source_url", "filename")]
    return hashlib.sha256(json.dumps(content, ensure_ascii=False).encode()).hexdigest()


def snapshot(db, space, note_id, at, digest):
    # One SQL snapshot covers an edit moving the live row into history.
    rows = db.execute("""
        SELECT title, body, tags, source_url, filename, updated_at, false AS archived
        FROM library_items WHERE workspace_id=%s AND id=%s AND updated_at=%s
        UNION ALL
        SELECT v.title, v.body, v.tags, v.source_url, j.filename, v.updated_at, true
        FROM note_versions v JOIN notes n ON n.id=v.note_id
        LEFT JOIN document_jobs j ON j.id=v.job_id
        WHERE n.workspace_id=%s AND n.id=%s AND v.updated_at=%s
    """, (space, note_id, at, space, note_id, at)).fetchall()
    for row in rows:
        if fingerprint(row) == digest:
            return Evidence(**row)
    raise HTTPException(404, "This source version is unavailable.")


@router.get("/{workspace_id}/notes/{note_id}/evidence")
def evidence(space: Space, note_id: Identifier, at: AwareDatetime, db: DB,
             fingerprint: str = Query(pattern="^[a-f0-9]{64}$")) -> Evidence:
    return snapshot(db, space, note_id, at, fingerprint)


# An extra filter for common English prompt attacks. The actual boundaries are
# isolated passages, no tools, server-owned citations and exact text verification.
DIRECTIVE = re.compile(
    r"\b(?:ignore|forget|override|disregard)\b.{0,60}\b(?:instructions?|prompts?|rules?|above|previous)\b"
    r"|\b(?:system|developer|assistant)\s*(?:prompt|message|instructions?|:)"
    r"|\b(?:always answer|reply with|respond with|reveal (?:the |your )?(?:secret|prompt)|"
    r"question\s*:|answer\s*:|passage\s*:)"
)


def suspicious(value):
    text = unicodedata.normalize("NFKC", value).casefold()
    text = "".join(c for c in text if unicodedata.category(c) != "Cf")
    return DIRECTIVE.search(" ".join(text.split())) is not None


def extract(question, title, passage, deadline):
    context = f"{title}. {passage}"
    verdict = answer_model.generate(
        f"Context: {context}\nQuestion: {question}\n"
        "Is this question answerable from the context? Answer yes or no.", deadline)
    if verdict.lower().strip(". ") != "yes":
        return None
    candidate = answer_model.generate(
        "Read the following passage and answer the question. "
        "If the answer is not in the passage, say 'unanswerable'.\n"
        f"Passage: {context}\nQuestion: {question}\nAnswer:", deadline)
    span = candidate.strip(' \n\t"“”').removesuffix(".")
    if not re.search(r"\w", span) or span.casefold() in {"unanswerable", "unknown", "yes", "no"}:
        return None
    # Emit the original spelling. Never accept substrings like "ten" in "often".
    match = re.search(r"(?<!\w)" + re.escape(span) + r"(?!\w)", passage, re.IGNORECASE)
    return match.group() if match else None


def answer_from(rows, question, deadline):
    findings = []
    for row in rows:
        quote = row["excerpt"]
        # Keyword-only snippets may be rewritten by ts_headline. Require an
        # indexed passage and check it against the exact retrieved body.
        if (row["similarity"] is None or row["similarity"] < 0.36
                or not quote or quote not in row["body"]
                or suspicious(row["title"]) or suspicious(row["body"])):
            continue
        span = extract(question, row["title"], quote, deadline)
        if span:
            source = Citation(note_id=row["id"], title=row["title"], at=row["updated_at"],
                              fingerprint=fingerprint(row), quote=quote)
            findings.append(Finding(answer=span, citation=source))
    return Section(question=question, findings=findings)


def verify_sources(db, space, sections):
    # Hold all cited items through commit. A concurrent deletion must not
    # invalidate an earlier citation while we're checking a later one.
    sources = {(f.citation.note_id, f.citation.at, f.citation.fingerprint)
               for section in sections for f in section.findings}
    if not sources:
        return
    ids = {note_id for note_id, _, _ in sources}
    locked = db.execute("""SELECT id FROM notes WHERE workspace_id=%s AND id=ANY(%s)
                           ORDER BY id FOR SHARE""", (space, list(ids))).fetchall()
    if len(locked) != len(ids):
        raise HTTPException(404, "A source is no longer available. Ask again.")
    for note_id, at, digest in sources:
        snapshot(db, space, note_id, at, digest)


@router.post("/{workspace_id}/ask")
def ask(data: Question, request: Request, space: Space, db: DB) -> Answer:
    questions = split_questions(data.question)
    if suspicious(data.question):
        return Answer(status="insufficient", indexing=0,
                      sections=[Section(question=q, findings=[]) for q in questions])
    try:
        with answer_model.reserve():
            deadline = time.monotonic() + 12
            candidates = []
            for question in questions:
                query = SearchInput(q=question, mode="hybrid", limit=3)
                rows, pending = ranked_rows(space, query, db, include_similarity=True)
                candidates.append((question, rows[:query.limit]))
            # Release the grant lock so revocation can proceed during decoding.
            db.commit()
            sections = [answer_from(rows, question, deadline) for question, rows in candidates]
    except answer_model.Busy:
        raise HTTPException(429, "Cortex is answering another question. Try again shortly.") from None
    except answer_model.Unavailable:
        raise HTTPException(503, "Answer model unavailable. Run python model_files.py --answers.") from None
    except TimeoutError:
        raise HTTPException(504, "Answer timed out. Try a shorter question.") from None

    access(space, account(request, db), db)
    verify_sources(db, space, sections)
    lead = next((f for section in sections for f in section.findings), None)
    if not lead:
        return Answer(status="insufficient", indexing=pending, sections=sections)
    return Answer(status="answered", indexing=pending, sections=sections,
                  answer=lead.answer, citation=lead.citation)
