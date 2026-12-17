"""Compare independently verified answer spans across workspace revisions."""
import hashlib
import json
import re
import time
import unicodedata
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import AwareDatetime, BaseModel, Field, field_validator, model_validator

import answer_model
from auth import DB, account
from models import Identifier, Input
from permissions import Space, access, required
from search import SearchInput, ranked_rows

router = APIRouter(prefix="/api/workspaces")


class Question(Input):
    question: str = Field(min_length=1, max_length=1800)
    context_id: Identifier | None = None
    mode: Literal["facts", "ask", "gather"] = "facts"

    @field_validator("question")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("Enter a question")
        value = " ".join(value.split())
        return value

    @model_validator(mode="after")
    def check_limits(self):
        if self.mode == "facts" and (len(self.question) > 256 or len(split_questions(self.question)) > 2):
            raise ValueError("Ask at most two short questions in facts mode")
        return self


def split_questions(value):
    return re.split(r"(?<=\?)\s+", value)


# Only resolve short references. A new self-contained question searches the
# whole workspace, even if the caller still has a prior citation selected.
REFERENCE = re.compile(r"\b(?:it|its|they|them|their)\b|\b(?:this|that)(?=[?.,!]|$)", re.I)
FRAGMENT = re.compile(r"(?:and )?(?:when|where|why|how|who|what (?:time|day|date|room))\??", re.I)


def resolve_question(data, db, space):
    questions = split_questions(data.question)
    if data.context_id is None or len(questions) != 1:
        return questions, None
    text = questions[0]
    fragment = FRAGMENT.fullmatch(text)
    if not fragment and not REFERENCE.search(text):
        return questions, None
    # Never accept prior answer text or a source title from the client.
    row = required(db.execute("""SELECT title FROM notes
                                 WHERE workspace_id=%s AND id=%s FOR SHARE""",
                              (space, data.context_id)).fetchone())
    title = " ".join(row["title"].split())
    if fragment:
        resolved = f"{text.rstrip('?')} is {title}?"
    else:
        def subject(match):
            return title + "'s" if match[0].lower() in {"its", "their"} else title

        resolved = REFERENCE.sub(subject, text, count=1)
    if len(resolved) > 256:
        raise HTTPException(422, "Please ask a shorter question or start a new topic.")
    return [resolved], data.context_id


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
    passages: list[Citation] = Field(default_factory=list, exclude_if=lambda rows: not rows)
    recurring: list[str] = Field(default_factory=list, exclude_if=lambda rows: not rows)


class Answer(BaseModel):
    status: Literal["answered", "insufficient", "gathered"]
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


COUNT_WORDS = (
    "zero one two three four five six seven eight nine ten eleven twelve thirteen "
    "fourteen fifteen sixteen seventeen eighteen nineteen"
).split()


def count_as_written(question, candidate, passage):
    """A model can turn a written count into digits. Cite only an unambiguous source span."""
    unit = re.match(r"how many\s+(\w+)\b", question, re.IGNORECASE)
    if not unit:
        return None
    noun = re.escape(unit[1])
    proposed = re.fullmatch(r"(1?[0-9])(?:\s+" + noun + r")?", candidate, re.IGNORECASE)
    if not proposed:
        return None
    # Only consider sentences mentioning the unit. A pronoun such as "each
    # one" in a later instruction is not a competing count.
    sentences = re.split(r"(?<=[.!?])\s+|\n+", passage)
    relevant = [s for s in sentences if re.search(r"\b" + noun + r"\b", s, re.IGNORECASE)]
    if len(relevant) != 1:
        return None
    numbers = re.findall(
        r"\b(?:" + "|".join(COUNT_WORDS) +
        r"|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|\d+)\b",
        relevant[0], re.IGNORECASE,
    )
    if len(numbers) != 1 or numbers[0].casefold() != COUNT_WORDS[int(proposed[1])]:
        return None
    match = re.search(r"(?<![\w-])" + numbers[0] + r"\s+" + noun + r"\b",
                      relevant[0], re.IGNORECASE)
    return numbers[0] if match else None


def extract(question, title, passage, deadline):
    # A quick capture's generated title repeats the body. Trailing hashtags
    # are indexing metadata; keep them in the citation but out of the prompt.
    repeated_title = passage.startswith(title.removesuffix("\u2026"))
    if repeated_title:
        context = re.sub(r"(?:\s+#[\w-]{1,32})+\s*$", "", passage)
        check = "Is this question answerable based on the context?"
    else:
        context = f"{title}. {passage}"
        check = "Is this question answerable from the passage?"
    verdict = answer_model.generate(
        f"Context: {context}\nQuestion: {question}\n{check} Answer yes or no.", deadline)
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
    evidence = context if repeated_title else passage
    match = re.search(r"(?<!\w)" + re.escape(span) + r"(?!\w)", evidence, re.IGNORECASE)
    return match.group() if match else count_as_written(question, span, evidence)


def focused_paragraph(question, title, passage):
    """Retry at most one paragraph when details are buried in a longer passage."""
    parts = [p.strip() for p in re.split(r"\n\s*\n", passage) if p.strip()]
    if len(parts) < 2:
        return None

    def words(text):
        return set(re.findall(r"\b\w{3,}\b", text.casefold()))

    terms = words(question) - words(title) - {
        "the", "and", "when", "what", "where", "why", "who", "which", "how",
        "for", "are", "was", "has", "should", "would", "can", "does", "did",
    }
    scores = [len(words(part) & terms) for part in parts]
    best = max(scores)
    if best < 2 or scores.count(best) != 1:
        return None
    return parts[scores.index(best)]


def answer_from(rows, question, deadline, *, follow_up=False):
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
        if not span and follow_up:
            detail = focused_paragraph(question, row["title"], quote)
            if detail:
                quote = detail
                span = extract(question, row["title"], quote, deadline)
        if span:
            source = Citation(note_id=row["id"], title=row["title"], at=row["updated_at"],
                              fingerprint=fingerprint(row), quote=quote)
            findings.append(Finding(answer=span, citation=source))
    return Section(question=question, findings=findings)


def gather_passages(rows, question, findings):
    """Build a short extractive brief. Keep one original passage per distinct item."""
    used = {f.citation.note_id for f in findings}
    terms = set(re.findall(r"\w{4,}", question.casefold()))
    seen = set()
    passages = []
    for row in rows:
        quote = row["excerpt"]
        if (row["id"] in used or not quote or quote not in row["body"]
                or row["similarity"] is None or row["similarity"] < 0.30
                or suspicious(row["title"]) or suspicious(row["body"])):
            continue
        # Prefer a complete sentence that contains the user's terms. Preserve
        # the passage for paraphrases with no literal overlap.
        sentences = re.split(r"(?<=[.!?])\s+|\n+", quote)
        if len(quote) > 240 and len(sentences) > 1:
            overlap = [len(terms.intersection(re.findall(r"\w+", s.casefold()))) for s in sentences]
            if max(overlap):
                quote = sentences[overlap.index(max(overlap))]
        key = " ".join(quote.casefold().split())
        if not key or key in seen:
            continue
        seen.add(key)
        used.add(row["id"])
        passages.append(Citation(note_id=row["id"], title=row["title"], at=row["updated_at"],
                                 fingerprint=fingerprint(row), quote=quote))
        if len(passages) == 5:
            break
    return passages


def recurring_terms(passages):
    """Find phrases actually present in two or more distinct sources."""
    stop = set("and are but can did does for from had has have how into its more our should "
               "that the their them then there these they this was were what when where which "
               "who why will with would your you about after before also only some than use".split())
    by_source = {}
    for source in passages:
        for sentence in re.split(r"[.!?\n,;:]", source.quote.casefold()):
            words = re.findall(r"\b[\w-]+\b", sentence)
            for i, word in enumerate(words):
                if word in stop or len(word) < 3 or word.isnumeric():
                    continue
                for size in (1, 2, 3):
                    phrase = words[i:i + size]
                    if len(phrase) == size and phrase[-1] not in stop and len(phrase[-1]) >= 3:
                        by_source.setdefault(" ".join(phrase), set()).add(source.note_id)
    terms = sorted((key for key, ids in by_source.items() if len(ids) >= 2),
                   key=lambda key: (-len(by_source[key]), -len(key.split()), -len(key), key))
    selected = []
    for term in terms:
        if not any(term in prior for prior in selected):
            selected.append(term)
        if len(selected) == 4:
            break
    return selected


def gather_topic(db, space, text):
    # Search separate parts of a large reflection. Interleave the rankings so
    # a densely covered first idea cannot displace every other idea.
    parts = split_questions(text)
    if len(parts) == 1 and len(text) <= 256:
        queries = [text]
    else:
        queries = [text[i:i + 256] for i in range(0, len(text), 256)] if len(text) > 256 else parts
        if len(queries) > 4:
            queries = [queries[round(i * (len(queries) - 1) / 3)] for i in range(4)]
    rankings = []
    for part in queries:
        query = SearchInput(q=part, mode="hybrid", limit=10)
        rows, pending = ranked_rows(space, query, db, include_similarity=True)
        rankings.append(rows[:query.limit])
    rows = [rank[i] for i in range(10) for rank in rankings if len(rank) > i]
    passages = gather_passages(rows, text, [])
    if len(passages) == 1:
        # One bounded expansion can connect a later observation to its origin.
        # Require a shared phrase as well as a close semantic match.
        seed = passages[0]
        query = SearchInput(q=seed.quote[:256], mode="semantic", limit=6)
        nearby, pending = ranked_rows(space, query, db, include_similarity=True)
        close = [row for row in nearby[:query.limit]
                 if row["id"] != seed.note_id and row["similarity"] >= 0.48]
        for candidate in gather_passages(close, text, []):
            if candidate.quote != seed.quote and any(
                    " " in term for term in recurring_terms([seed, candidate])):
                passages.append(candidate)
            if len(passages) == 3:
                break
    section = Section(question=text, findings=[], passages=passages, recurring=recurring_terms(passages))
    verify_sources(db, space, [section], current_only=True)
    return Answer(status="gathered" if passages else "insufficient", indexing=pending, sections=[section])


def verify_sources(db, space, sections, *, current_only=False):
    # Hold all cited items through commit. A concurrent deletion must not
    # invalidate an earlier citation while we're checking a later one.
    sources = {(f.citation.note_id, f.citation.at, f.citation.fingerprint)
               for section in sections for f in section.findings}
    sources.update((p.note_id, p.at, p.fingerprint) for section in sections for p in section.passages)
    if not sources:
        return
    ids = {note_id for note_id, _, _ in sources}
    locked = db.execute("""SELECT id FROM notes WHERE workspace_id=%s AND id=ANY(%s)
                           ORDER BY id FOR SHARE""", (space, list(ids))).fetchall()
    if len(locked) != len(ids):
        raise HTTPException(404, "A source is no longer available. Ask again.")
    for note_id, at, digest in sources:
        source = snapshot(db, space, note_id, at, digest)
        if current_only and source.archived:
            raise HTTPException(409, "The source changed while answering. Ask again.")


@router.post("/{workspace_id}/ask")
def ask(data: Question, request: Request, space: Space, db: DB) -> Answer:
    explore = data.mode == "gather" or len(data.question) > 256 or len(split_questions(data.question)) > 2
    questions, context_id = ([data.question], None) if explore else resolve_question(data, db, space)
    if suspicious(data.question) or any(suspicious(q) for q in questions):
        return Answer(status="insufficient", indexing=0,
                      sections=[Section(question=q, findings=[]) for q in questions])
    try:
        if explore:
            return gather_topic(db, space, data.question)
        with answer_model.reserve():
            deadline = time.monotonic() + 12
            candidates = []
            for question in questions:
                query = SearchInput(q=question, mode="hybrid", limit=6 if data.mode == "ask" else 3)
                rows, pending = ranked_rows(space, query, db, include_similarity=True,
                                            note_id=context_id)
                candidates.append((question, rows[:query.limit]))
            # Release the grant lock so revocation can proceed during decoding.
            db.commit()
            sections = []
            for question, rows in candidates:
                section = answer_from(rows[:3], question, deadline, follow_up=context_id is not None)
                if data.mode == "ask":
                    section.passages = gather_passages(rows, question, section.findings)
                    section.recurring = recurring_terms([f.citation for f in section.findings] + section.passages)
                sections.append(section)
    except answer_model.Busy:
        raise HTTPException(429, "Cortex is answering another question. Try again shortly.") from None
    except answer_model.Unavailable:
        raise HTTPException(503, "Answer model unavailable. Run python model_files.py --answers.") from None
    except TimeoutError:
        raise HTTPException(504, "Answer timed out. Try a shorter question.") from None

    access(space, account(request, db), db)
    verify_sources(db, space, sections, current_only=context_id is not None or data.mode == "ask")
    lead = next((f for section in sections for f in section.findings), None)
    if not lead:
        return Answer(status="insufficient", indexing=pending, sections=sections)
    return Answer(status="answered", indexing=pending, sections=sections,
                  answer=lead.answer, citation=lead.citation)
