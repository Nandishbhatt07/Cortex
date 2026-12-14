"""Account-bound invitations, owner controls and revocation."""
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import Field

from auth import DB, User
from models import Identifier, Input
from permissions import Managed, required

router = APIRouter(prefix="/api")
members = "/workspaces/{workspace_id}/members"
member = members + "/{membership_id}"
inbox = "/invitations"
invitation = inbox + "/{membership_id}"


class Role(Input):
    role: Literal["viewer", "editor"]


class Invite(Role):
    username: str = Field(pattern=r"^[a-zA-Z0-9_]{3,32}$")


@router.get(members)
def list_members(space: Managed, db: DB):
    return db.execute("""
        SELECT m.id, a.username, m.role, m.accepted_at IS NOT NULL AS active, m.expires_at
        FROM workspace_memberships m JOIN accounts a ON a.id=m.account_id
        WHERE m.workspace_id=%s AND (m.accepted_at IS NOT NULL OR m.expires_at>now())
        ORDER BY active DESC, a.username
    """, (space,)).fetchall()


@router.post(members, status_code=201)
def invite(space: Managed, user: User, data: Invite, db: DB):
    if user["demo"]:
        raise HTTPException(403, "Use a registered account to invite people.")
    username = data.username.lower()
    if username == user["username"]:
        raise HTTPException(422, "You already own this workspace.")
    person = db.execute("""SELECT id FROM accounts
                           WHERE username=%s AND password_hash IS NOT NULL""",
                        (username,)).fetchone()
    if not person:
        raise HTTPException(404, "No registered account with that username.")
    account = person["id"]
    db.execute("""DELETE FROM workspace_memberships WHERE workspace_id=%s AND account_id=%s
                  AND accepted_at IS NULL AND expires_at<=now()""", (space, account))
    row = db.execute("""
        INSERT INTO workspace_memberships(workspace_id,account_id,role)
        VALUES (%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id
    """, (space, account, data.role)).fetchone()
    if not row:
        raise HTTPException(409, "Already invited or a member.")
    return row


@router.get(inbox)
def invitations(user: User, db: DB):
    return db.execute("""
        SELECT m.id, w.name, a.username AS owner, m.role, m.expires_at
        FROM workspace_memberships m JOIN workspaces w ON w.id=m.workspace_id
        JOIN accounts a ON a.id=w.owner_id
        WHERE m.account_id=%s AND m.accepted_at IS NULL AND m.expires_at>now()
        ORDER BY m.id DESC
    """, (user["id"],)).fetchall()


@router.post(invitation + "/accept")
def accept(membership_id: Identifier, user: User, db: DB):
    return required(db.execute("""
        UPDATE workspace_memberships SET accepted_at=clock_timestamp()
        WHERE id=%s AND account_id=%s AND accepted_at IS NULL AND expires_at>now()
        RETURNING workspace_id
    """, (membership_id, user["id"])).fetchone())


@router.delete(invitation, status_code=204)
def decline(membership_id: Identifier, user: User, db: DB):
    required(db.execute("""DELETE FROM workspace_memberships
                           WHERE id=%s AND account_id=%s AND accepted_at IS NULL RETURNING id""",
                        (membership_id, user["id"])).fetchone())


def cancel_imports(db, space, account):
    # The worker also locks the job before publishing. Whichever operation
    # commits first decides whether a queued replacement can become visible.
    db.execute("""UPDATE document_jobs SET state='failed',payload=NULL,lease_until=NULL,
                  error='Import cancelled because workspace permissions changed.'
                  WHERE workspace_id=%s AND submitted_by=%s AND state IN ('queued','running')""",
               (space, account))


@router.put(member, status_code=204)
def change_role(membership_id: Identifier, data: Role, space: Managed, db: DB):
    row = required(db.execute("""UPDATE workspace_memberships SET role=%s
                                 WHERE workspace_id=%s AND id=%s AND accepted_at IS NOT NULL
                                 RETURNING account_id""",
                              (data.role, space, membership_id)).fetchone())
    if data.role == "viewer":
        cancel_imports(db, space, row["account_id"])


@router.delete(member, status_code=204)
def revoke(membership_id: Identifier, space: Managed, db: DB):
    row = required(db.execute("""DELETE FROM workspace_memberships
                                 WHERE workspace_id=%s AND id=%s RETURNING account_id""",
                              (space, membership_id)).fetchone())
    cancel_imports(db, space, row["account_id"])
