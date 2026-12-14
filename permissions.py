"""Workspace grants used by both HTTP reads and mutations."""
from typing import Annotated

from fastapi import Depends, HTTPException

from auth import DB, User
from models import Identifier


def required(row):
    if not row:
        raise HTTPException(404, "Item or workspace not found.")
    return row


def access(workspace_id: Identifier, user: User, db: DB):
    owner = db.execute("SELECT owner_id FROM workspaces WHERE id=%s", (workspace_id,)).fetchone()
    if required(owner)["owner_id"] == user["id"]:
        return workspace_id, "owner"
    # Hold the accepted grant through commit. A downgrade/revocation waits for
    # authorized work, and subsequent requests see the new permission.
    grant = db.execute("""SELECT role FROM workspace_memberships
                          WHERE workspace_id=%s AND account_id=%s AND accepted_at IS NOT NULL
                          FOR SHARE""", (workspace_id, user["id"])).fetchone()
    return workspace_id, required(grant)["role"]


Grant = Annotated[tuple[int, str], Depends(access, scope="function")]


def readable(grant: Grant):
    return grant[0]


def writable(grant: Grant):
    if grant[1] == "viewer":
        raise HTTPException(403, "This workspace is read-only.")
    return grant[0]


def managed(grant: Grant):
    if grant[1] != "owner":
        raise HTTPException(403, "Only the owner can manage sharing.")
    return grant[0]


Space = Annotated[int, Depends(readable, scope="function")]
Writable = Annotated[int, Depends(writable, scope="function")]
Managed = Annotated[int, Depends(managed, scope="function")]
