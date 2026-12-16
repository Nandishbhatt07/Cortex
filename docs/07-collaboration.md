# Workspace collaboration

Sharing covers the whole workspace, including existing items, earlier versions, original files and future additions. Use a separate workspace for material you want to share. Demo libraries stay private. Both participants need registered local accounts on the same Cortex instance.

## Try it with two accounts

1. Open [Cortex](http://127.0.0.1:8030/) in two separate browser profiles, or one regular and one private window. Two ordinary tabs in a profile share a session. Use synthetic data. Signing out of a sample library ends access to that demo.
2. Create or sign in to a different local account in each window. In the owner's window, create a workspace called **Search lab** and add a test note.
3. Select **Sharing & invitations** in the sidebar. Under **Access**, enter the other username. Leave **Viewer** selected and choose **Invite**. The invitation stays pending for up to seven days. No email is sent.
4. In the recipient window, open **Sharing & invitations** and select **Invitations**. Refresh the dialog if it was already open. Verify the owner and role before choosing **Accept**. The shared workspace opens with a **View only** label.
5. Search for the note and open it. In the owner's window, refresh the access list and change the member to **Editor**. Return to the recipient window, edit the note and save. Reload the owner's library to see the change.
6. With the saved shared item open in the recipient's window, choose **Remove** in the owner's access list. Return to the recipient window. The shared content clears and an owned workspace opens. The saved revision remains available to the owner.

## Permission matrix

| Operation | Owner | Editor | Viewer | Pending or revoked |
| --- | --- | --- | --- | --- |
| Browse items, search, graph and backlinks | Yes | Yes | Yes | No |
| View versions, import status and download original files | Yes | Yes | Yes | No |
| Create, edit or delete items and links | Yes | Yes | No | No |
| Import, replace or restore a document | Yes | Yes | No | No |
| Save a browser capture | Yes | Yes | No | No |
| Invite, list members, change roles or revoke | Yes | No | No | No |

Only the addressed account can accept or decline a pending invitation. The owner can cancel it. Invitations cannot transfer ownership. Changing an outstanding invitation's role requires cancelling it and inviting again. Accepting after expiry, cancellation or a previous acceptance fails.

## Revocation and limits

FastAPI checks the current database grant for each operation. No session restart is needed. An operation that already holds a valid grant can finish before a role change commits. Subsequent requests use the new policy. Downgrading or revoking an editor cancels unpublished imports submitted by that account and discards their pending bytes. The worker checks the job state and attempt number under lock before publishing. Published files remain in the workspace.

The browser checks an active shared workspace on window focus and every 15 seconds while running. Background browser throttling or network failures can delay this check. A role change resets the workspace view, including unsaved drafts. Revocation cannot recall material already delivered or downloaded. Refresh to see another person's content changes. Edits that supply the original revision receive a conflict if the item changed. Clients that omit the revision can still overwrite a concurrent edit. Earlier versions remain in history. There is no live co-editing or automatic merge.

This is a local development build. Inviting an unknown username exposes whether that name is registered. Before public deployment, address account enumeration, invitation abuse, authentication throttling and audit logging.

## API

Every route requires authentication. Unknown or inaccessible workspaces return 404. Members attempting forbidden actions receive 403. The application returns 401 for a missing or expired session.

| Route | Purpose |
| --- | --- |
| `GET /api/workspaces` | List owned and accepted workspaces with owner and current role. |
| `GET /api/workspaces/{workspace_id}/members` | Owner lists members and unexpired invitations. |
| `POST /api/workspaces/{workspace_id}/members` | Invite an existing username with role `viewer` or `editor`. Duplicates return 409. |
| `PUT /api/workspaces/{workspace_id}/members/{membership_id}` | Change an accepted member's role. |
| `DELETE /api/workspaces/{workspace_id}/members/{membership_id}` | Cancel an invitation or revoke a member. |
| `GET /api/invitations` | List the signed-in user's pending invitations. |
| `POST /api/invitations/{membership_id}/accept` | Accept once and return the shared workspace ID. |
| `DELETE /api/invitations/{membership_id}` | Decline a pending invitation. |

## Review after building

Run the [test suites](../README.md#tests). For a focused exercise, run `uv run --locked python -m unittest -v test_api.LibraryTests.test_collaboration_permissions_and_live_revocation test_api.LibraryTests.test_downgrade_and_revocation_cancel_unpublished_imports`.

Predict the result when a worker claims a replacement, the owner revokes access, then the worker finishes extraction. Explain which database rows serialize the operations. Why does search require read access even though it uses POST? What would change if only some documents in a workspace were shared?
