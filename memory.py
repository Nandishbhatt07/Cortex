"""Fast capture and per-reader review dates for ordinary library items."""
import hashlib
import re
from datetime import date
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import Field, field_validator

from auth import DB, User
from models import Identifier, Input, Note
from permissions import Space, Writable, required

router = APIRouter(prefix="/api/workspaces/{workspace_id}")


class ListedNote(Note):
    pinned: bool = False
    review_on: date | None = None


class Pin(Input):
    pinned: bool = Field(strict=True)


@router.put("/notes/{note_id}/pin")
def pin(note_id: Identifier, data: Pin, space: Space, user: User, db: DB):
    """Pins belong to the reader. They never edit the underlying note."""
    required(db.execute("SELECT id FROM notes WHERE workspace_id=%s AND id=%s FOR KEY SHARE",
                        (space, note_id)).fetchone())
    key = (user["id"], note_id)
    if data.pinned:
        db.execute("INSERT INTO pins(account_id,note_id) VALUES (%s,%s) ON CONFLICT DO NOTHING", key)
    else:
        db.execute("DELETE FROM pins WHERE account_id=%s AND note_id=%s", key)
    return data


class Schedule(Input):
    review_on: date | None


class QuickNote(Input):
    request_id: UUID
    text: str = Field(min_length=1, max_length=100_000)
    review_on: date | None = None
    # Paired questions can each return up to six distinct items.
    sources: list[Identifier] = Field(default_factory=list, max_length=12)

    @field_validator("text")
    @classmethod
    def meaningful(cls, value):
        if not value.strip():
            raise ValueError("Enter a thought")
        return value.strip()


def set_date(db, account, note_id, day):
    if day is None:
        db.execute("DELETE FROM reviews WHERE account_id=%s AND note_id=%s", (account, note_id))
    else:
        db.execute("""INSERT INTO reviews(account_id,note_id,review_on) VALUES (%s,%s,%s)
                      ON CONFLICT (account_id,note_id) DO UPDATE SET review_on=excluded.review_on""",
                   (account, note_id, day))


@router.put("/notes/{note_id}/review")
def review(note_id: Identifier, data: Schedule, space: Space, user: User, db: DB):
    required(db.execute("SELECT id FROM notes WHERE workspace_id=%s AND id=%s FOR KEY SHARE",
                        (space, note_id)).fetchone())
    set_date(db, user["id"], note_id, data.review_on)
    return data


@router.post("/quick")
def capture(data: QuickNote, space: Writable, user: User, db: DB) -> ListedNote:
    # A unique insert serializes duplicate requests, including concurrent retries.
    key = (user["id"], space, data.request_id)
    digest = hashlib.sha256(data.model_dump_json().encode()).digest()
    claimed = db.execute("""INSERT INTO capture_receipts(account_id,workspace_id,request_id,digest)
                            VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING request_id""",
                         (*key, digest)).fetchone()
    if claimed:
        sources = sorted(set(data.sources))
        if sources:
            found = db.execute("""SELECT id FROM notes WHERE workspace_id=%s AND id=ANY(%s)
                                  ORDER BY id FOR KEY SHARE""", (space, sources)).fetchall()
            if len(found) != len(sources):
                raise HTTPException(404, "A source is no longer available.")
        first = " ".join(data.text.splitlines()[0].split())
        title = first if len(first) <= 76 else first[:75].rstrip() + "…"
        tags = [s.casefold() for s in re.findall(r"(?<!\S)#([\w-]{1,32})(?![\w-])", data.text)]
        tags = list(dict.fromkeys(tag for tag in tags if len(tag) <= 32))[:12]
        note_id = db.execute("""INSERT INTO notes(workspace_id,title,body,tags)
                                VALUES (%s,%s,%s,%s) RETURNING id""",
                             (space, title, data.text, tags)).fetchone()["id"]
        if sources:
            db.execute("""INSERT INTO item_links(workspace_id,source_id,target_id)
                          SELECT %s, %s, unnest(%s::bigint[])""", (space, note_id, sources))
        if data.review_on:
            set_date(db, user["id"], note_id, data.review_on)
        db.execute("""UPDATE capture_receipts SET note_id=%s
                      WHERE account_id=%s AND workspace_id=%s AND request_id=%s""", (note_id, *key))
    else:
        receipt = required(db.execute("""SELECT digest,note_id FROM capture_receipts
                                         WHERE account_id=%s AND workspace_id=%s AND request_id=%s""",
                                      key).fetchone())
        if receipt["digest"] != digest or not receipt["note_id"]:
            raise HTTPException(409, "This save was already used. Check the library before retrying.")
        note_id = receipt["note_id"]
    return required(db.execute("""SELECT i.*,r.review_on FROM library_items i
                                  LEFT JOIN reviews r ON r.note_id=i.id AND r.account_id=%s
                                  WHERE i.workspace_id=%s AND i.id=%s""",
                               (user["id"], space, note_id)).fetchone())
