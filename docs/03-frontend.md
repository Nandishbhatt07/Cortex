# Milestone 3 · Browser library

The [demo](../README.md#try-the-demo) uses the same session and PostgreSQL workspaces as the previous browser interface. Next.js exports a static page and assets. FastAPI serves them on the same address as the authenticated API. The export contains no account or workspace data.

## Manual checks

| Action | Expected behavior |
| --- | --- |
| Open the sample library | Show a loading state followed by the workspace cards. |
| Enter a word from a bookmark URL or note body | The visible items update as you type. Clear the search to restore the collection. |
| Switch between grid and list | Sorting and the current filter stay in place. |
| Select Connections and choose an item | Items sharing the most tags appear first. Each result names the shared tags. |
| Switch to an empty workspace | Show an invitation to add the first item. A slow response from the previous workspace cannot populate the new one. |
| Enter a title, body and the source URL `https://user@example.org` | The API rejects the embedded username. The editor should keep the draft open. Replace the URL with `https://example.org` and save again. |
| Reload after saving | The saved entry still exists. Select its workspace if it was not the first one. |

Drafts live in the open editor. A failed request preserves the fields for correction or retry. Closing a dirty editor asks for confirmation. Reloading the page can lose unsaved changes. If a request times out, check the library before repeating a creation because the server may have saved it.

## Review after building

- What prevents a delayed response from populating the wrong workspace? Where does the API enforce ownership?
- What does the browser receive before it knows which account is signed in?
- Why do we examine the HTTP status before replacing an edited item?
- Which problems would server-side search solve as a library grows?

The [frontend tests](../frontend/tests/library.test.tsx) use a simulated browser and controlled responses. The [API suite](../test_api.py) runs against PostgreSQL and checks same-origin asset delivery.
