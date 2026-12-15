import hashlib
import secrets
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from psycopg import Connection
from psycopg.errors import UniqueViolation

from database import connect
from models import Credentials, Input
from pydantic import Field, SecretStr

router = APIRouter(prefix="/api/auth")
hasher = PasswordHasher()
dummy = hasher.hash(secrets.token_hex(32))
cookie = "cortex_session"


def connection(request: Request):
    with connect(request.app.state.url) as db:
        yield db


DB = Annotated[Connection, Depends(connection, scope="function")]


def digest(token):
    return hashlib.sha256(token.encode()).digest()


def account(request: Request, db: DB):
    row = db.execute(
        """SELECT a.id, username, password_hash IS NULL AS demo
           FROM sessions s JOIN accounts a ON a.id = s.account_id
           WHERE token_hash = %s AND expires_at > now()""",
        (digest(request.cookies.get(cookie, "")),),
    ).fetchone()
    if not row:
        raise HTTPException(401, "Sign in to continue.")
    return row


User = Annotated[dict, Depends(account, scope="function")]


def start_session(db, request, response, user_id):
    token = secrets.token_urlsafe(32)
    db.execute("DELETE FROM sessions WHERE token_hash = %s OR expires_at <= now()",
               (digest(request.cookies.get(cookie, "")),))
    db.execute("""DELETE FROM accounts WHERE password_hash IS NULL
                  AND created_at < now() - interval '1 day'""")
    db.execute("INSERT INTO sessions VALUES (%s, %s, now() + interval '1 day')",
               (digest(token), user_id))
    response.set_cookie(cookie, token, max_age=86400, httponly=True,
                        samesite="strict", secure=request.url.scheme == "https", path="/api")


def new_account(db, username, password_hash, workspace):
    row = db.execute(
        """INSERT INTO accounts (username, password_hash) VALUES (%s, %s)
           ON CONFLICT DO NOTHING RETURNING id""", (username, password_hash)
    ).fetchone()
    if not row:
        raise HTTPException(409, "That username is taken.")
    space = db.execute(
        "INSERT INTO workspaces (owner_id, name) VALUES (%s, %s) RETURNING id",
        (row["id"], workspace),
    ).fetchone()
    return row["id"], space["id"]


@router.get("/me")
def me(user: User):
    return user


@router.post("/register", status_code=201)
def register(data: Credentials, db: DB, request: Request, response: Response):
    user_id, _ = new_account(db, data.username, hasher.hash(data.password.get_secret_value()), "Personal")
    start_session(db, request, response, user_id)
    return {"username": data.username}


@router.post("/keep")
def keep_library(data: Credentials, user: User, db: DB, request: Request, response: Response):
    """Upgrade the signed-in sample account in place without copying items or versions."""
    if not user["demo"]:
        raise HTTPException(409, "This library already belongs to a local account.")
    password_hash = hasher.hash(data.password.get_secret_value())
    try:
        row = db.execute("""UPDATE accounts SET username=%s, password_hash=%s
                            WHERE id=%s AND password_hash IS NULL
                            RETURNING id, username""",
                         (data.username, password_hash, user["id"])).fetchone()
    except UniqueViolation:
        raise HTTPException(409, "That username is taken.") from None
    if not row:
        raise HTTPException(409, "Sample account changed. Reload and try again.")
    db.execute("DELETE FROM sessions WHERE account_id=%s", (user["id"],))
    start_session(db, request, response, user["id"])
    return {**row, "demo": False}


def limit_login(db, address, username):
    """Limit bursts before expensive password verification, across app processes."""
    db.execute("DELETE FROM login_windows WHERE started_at < now() - interval '1 minute'")
    for key, limit in [(f"address:{address}", 40), (f"login:{address}:{username}", 8)]:
        count = db.execute("""INSERT INTO login_windows(bucket,attempts) VALUES (%s,1)
                              ON CONFLICT (bucket) DO UPDATE SET attempts=login_windows.attempts+1
                              RETURNING attempts""", (digest(key),)).fetchone()["attempts"]
        if count > limit:
            db.commit()
            raise HTTPException(429, "Too many sign-in attempts. Try again in a minute.",
                                headers={"Retry-After": "60"})
    # Failed credentials roll back their transaction, so commit the attempt first.
    db.commit()


@router.post("/login")
def login(data: Credentials, db: DB, request: Request, response: Response):
    limit_login(db, request.client.host if request.client else "local", data.username)
    row = db.execute("SELECT id, password_hash FROM accounts WHERE username = %s FOR SHARE",
                     (data.username,)).fetchone()
    try:
        hasher.verify(row["password_hash"] if row else dummy, data.password.get_secret_value())
    except VerifyMismatchError:
        raise HTTPException(401, "Incorrect username or password.") from None
    if not row:
        raise HTTPException(401, "Incorrect username or password.")
    start_session(db, request, response, row["id"])
    return {"username": data.username}


@router.post("/logout", status_code=204)
def logout(db: DB, request: Request, response: Response):
    db.execute("DELETE FROM sessions WHERE token_hash = %s",
               (digest(request.cookies.get(cookie, "")),))
    response.delete_cookie(cookie, path="/api")


@router.post("/demo", status_code=201)
def demo(db: DB, request: Request, response: Response):
    user_id, space = new_account(db, "demo-" + secrets.token_hex(12), None, "Research lab")
    examples = [
        ("PostgreSQL documentation", "Reference for the search index experiment.",
         ["databases", "search"], "https://www.postgresql.org/docs/"),
        ("Graph traversal", "Trace a path through a maze. Compare the cells visited by breadth-first and depth-first search.",
         ["algorithms", "graphs"], None),
        ("Retrieval experiments", "Collect ten questions from my reading list. Mark the sources I expect to find for each one.",
         ["search", "research"], None),
        ("NetworkX library", "Explore the graph examples and sketch a map of the papers in my reading list.",
         ["graphs", "research"], "https://networkx.org/"),
        ("Building a knowledge map", "Start with one question. Collect sources, connect shared topics, then write a short synthesis in my own words.",
         ["research", "graphs"], None),
    ]
    ids = []
    for title, body, tags, link in examples:
        note = db.execute("""INSERT INTO notes (workspace_id,title,body,tags,source_url)
                      VALUES (%s,%s,%s,%s,%s) RETURNING id""",
                          (space, title, body, tags, link)).fetchone()
        ids.append(note["id"])
    for source, target in [(4, 1), (1, 3), (4, 2), (2, 0)]:
        db.execute("INSERT INTO item_links(workspace_id,source_id,target_id) VALUES (%s,%s,%s)",
                   (space, ids[source], ids[target]))
    start_session(db, request, response, user_id)
    return {"demo": True}


class Reset(Credentials):
    code: SecretStr = Field(min_length=1, max_length=128)


class ConfirmPassword(Input):
    password: SecretStr = Field(min_length=12, max_length=128)


@router.post("/recovery-code")
def issue_code(data: ConfirmPassword, request: Request, db: DB, user: User):
    if user["demo"]:
        raise HTTPException(403, "Keep this library before setting up recovery.")
    limit_login(db, request.client.host if request.client else "local", user["username"])
    row = db.execute("SELECT password_hash FROM accounts WHERE id=%s FOR UPDATE",
                     (user["id"],)).fetchone()
    if not row or account(request, db)["id"] != user["id"]:
        raise HTTPException(401, "Sign in again.")
    try:
        hasher.verify(row["password_hash"], data.password.get_secret_value())
    except VerifyMismatchError:
        raise HTTPException(403, "Check your current password.") from None
    token = secrets.token_hex(24)
    db.execute("UPDATE accounts SET recovery_digest=%s WHERE id=%s",
               (digest(token), user["id"]))
    return {"code": "-".join(token[i:i+8] for i in range(0, len(token), 8))}


@router.post("/recover", status_code=204)
def recover(data: Reset, request: Request, db: DB):
    limit_login(db, request.client.host if request.client else "local", data.username)
    token = data.code.get_secret_value().strip().lower().replace("-", "")
    row = db.execute("""SELECT id FROM accounts WHERE username=%s AND password_hash IS NOT NULL
                        AND recovery_digest=%s FOR UPDATE""",
                     (data.username, digest(token))).fetchone()
    if not row:
        raise HTTPException(400, "Check your username and recovery code.")
    password = hasher.hash(data.password.get_secret_value())
    db.execute("UPDATE accounts SET password_hash=%s, recovery_digest=NULL WHERE id=%s",
               (password, row["id"]))
    db.execute("DELETE FROM sessions WHERE account_id=%s", (row["id"],))
