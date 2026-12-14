# Milestone 2 · Private knowledge library

[Run the demo](../README.md#try-the-demo). Start with the shared tag between a bookmark and a note, then add a workspace. Use two separate browsers or browser profiles to compare accounts. Tabs within a profile share the same session.

## API contract

| Operation | Route | Expected result |
| --- | --- | --- |
| Register, sign in, sign out | POST /api/auth/register, /login, /logout under the same auth prefix | Set or revoke the session cookie |
| Check session | GET /api/auth/me | Account identity or 401 |
| Create temporary demo | POST /api/auth/demo | A fresh sample library |
| List or create owned workspaces | GET or POST /api/workspaces | A list or one new workspace |
| List or save items | GET or POST /api/workspaces/{workspace_id}/notes | A list or a created item with a Location header |
| Read, replace or delete | GET, PUT or DELETE /api/workspaces/{workspace_id}/notes/{note_id} | One item, a replacement or 204 |

Both create and replace take a title, a body, optional tags and an optional HTTP or HTTPS source URL. A source makes the item a bookmark. Titles are trimmed. The API preserves body whitespace. It normalizes tag case and internal spacing, removes duplicates, and accepts up to 12 tags of 32 characters. A full replacement drops omitted optional fields.

## Review after building

1. Register account A and save an item. Copy its API URL. With account B signed in, request the same URL and expect 404. Try the item's ID under a workspace B owns. Why are both checks necessary?
2. Compare a page refresh, a server restart and a sign-out. Which data lives in PostgreSQL and which data lives in the browser?
3. Explain why two notes might be related through a tag even if neither links directly to the other. When would you store explicit edges?
4. A failed save must preserve the draft. Predict the result for a whitespace-only title, reproduce it and inspect the response.

The [integration tests](../test_api.py) cover account isolation, revocation, expiry, edits and new application instances. The [validation tests](../test_notes.py) cover title, body, tag and link rules.
