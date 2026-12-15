"""Personal conversations. A thread is private to one account in one workspace."""
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from psycopg.types.json import Jsonb
from pydantic import Field, ValidationError

import reason_model
from auth import DB, User, account
from models import Identifier, Input
from permissions import Space, access, required
from reflection import Draft, Prompt, synthesize

router = APIRouter(prefix="/api/workspaces/{workspace_id}/chats")


class Message(Input):
    question: str = Field(min_length=1, max_length=1800, pattern=r"\S")
    mode: Literal["general", "notes"]
    thread: Identifier | None = None
    after: Identifier | None = None


def owned(db, space, user, thread, *, lock=False):
    return required(db.execute("""
        SELECT id, mode, title FROM conversations
        WHERE id=%s AND workspace_id=%s AND account_id=%s
    """ + (" FOR UPDATE" if lock else ""), (thread, space, user["id"])).fetchone())


@router.get("")
def threads(space: Space, db: DB, user: User):
    return db.execute("""SELECT id, mode, title, updated_at FROM conversations
                         WHERE workspace_id=%s AND account_id=%s ORDER BY updated_at DESC,id DESC""",
                      (space, user["id"])).fetchall()


@router.get("/{thread}")
def read(thread: Identifier, space: Space, db: DB, user: User):
    owned(db, space, user, thread)
    return db.execute("""SELECT id, question, answer, sources, created_at FROM conversation_turns
                         WHERE conversation_id=%s ORDER BY id""", (thread,)).fetchall()


@router.delete("/{thread}", status_code=204)
def remove(thread: Identifier, space: Space, db: DB, user: User):
    owned(db, space, user, thread, lock=True)
    db.execute("DELETE FROM conversations WHERE id=%s", (thread,))


def context(db, data):
    # Always retain the opening goal, two recent turns and two older topic matches.
    rows = db.execute("""
        WITH recent AS (SELECT id FROM conversation_turns WHERE conversation_id=%s
                        ORDER BY id DESC LIMIT 2),
        first AS (SELECT min(id) AS id FROM conversation_turns WHERE conversation_id=%s),
        terms AS (
            SELECT to_tsquery('simple',string_agg(quote_literal(term),' | ')) AS q
            FROM unnest(tsvector_to_array(to_tsvector('english',%s))) AS term
        ), older AS (
            SELECT id FROM conversation_turns, terms
            WHERE conversation_id=%s AND id NOT IN (SELECT id FROM recent)
              AND id NOT IN (SELECT id FROM first)
              AND to_tsvector('english',question) @@ q
            ORDER BY ts_rank(to_tsvector('english',question),q) DESC,id DESC LIMIT 2
        )
        SELECT id,question,answer FROM conversation_turns WHERE id IN
        (SELECT id FROM recent UNION SELECT id FROM first UNION SELECT id FROM older)
        ORDER BY id
    """, (data.thread, data.thread, data.question, data.thread)).fetchall()
    if not rows or rows[-1]["id"] != data.after:
        raise HTTPException(409, "Conversation changed. Reopen it before replying.")
    # Never feed old generated claims to the evidence-backed model.
    if data.mode == "notes":
        return [{"user": r["question"][:270]} for r in rows]
    return [{"user": r["question"][:420], "assistant": (r["answer"] or "")[:460]} for r in rows]


@router.post("")
def send(data: Message, request: Request, space: Space, db: DB, user: User):
    history = []
    if data.thread:
        if owned(db, space, user, data.thread)["mode"] != data.mode:
            raise HTTPException(409, "Start a new conversation to switch modes.")
        history = context(db, data)
    elif data.after is not None:
        raise HTTPException(422, "Missing conversation.")
    question = data.question.strip()
    sources, inputs = [], []
    if data.mode == "general":
        db.commit()
        raw = reason_model.generate(question, [], history=history, general=True)
        try:
            answer = Draft.model_validate(raw, strict=True).answer.strip()
        except ValidationError:
            raise HTTPException(502, "Incomplete answer. Try again.") from None
        if not answer:
            raise HTTPException(502, "No answer generated. Rephrase the question.")
    else:
        result = synthesize(Prompt(question=question), request, space, db, history=history)
        answer = result.answer or "I couldn't find enough evidence in this workspace."
        inputs = [m.note_id for m in result.memories]
        sources = [m.model_dump(mode="json") for m in result.memories if m.number in result.sources]

    if account(request, db)["id"] != user["id"]:
        raise HTTPException(401, "Session changed.")
    access(space, user, db)
    thread = data.thread
    if thread:
        owned(db, space, user, thread, lock=True)
        head = db.execute("SELECT max(id) AS id FROM conversation_turns WHERE conversation_id=%s",
                          (thread,)).fetchone()["id"]
        if head != data.after:
            raise HTTPException(409, "Conversation changed. Reopen it before replying.")
        db.execute("UPDATE conversations SET updated_at=clock_timestamp() WHERE id=%s", (thread,))
    else:
        thread = db.execute("""INSERT INTO conversations(account_id,workspace_id,mode,title)
                               VALUES (%s,%s,%s,%s) RETURNING id""",
                            (user["id"], space, data.mode, question[:90])).fetchone()["id"]
    turn = db.execute("""INSERT INTO conversation_turns(conversation_id,question,answer,sources,inputs)
                         VALUES (%s,%s,%s,%s,%s) RETURNING id, question, answer, sources, created_at""",
                      (thread, question, answer, Jsonb(sources), inputs)).fetchone()
    return {"thread": thread, "turn": turn}
