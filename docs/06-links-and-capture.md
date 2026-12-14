# Connections and browser capture

## Try the graph

1. Open [Cortex](http://127.0.0.1:8030/) and choose **Explore a sample library** if signed out. New demo workspaces have four links. Existing libraries keep their own data.
2. Select **Connections** and choose **Graph traversal** under **Start from**. In a new demo, **Building a knowledge map** links to this note and the note links to **NetworkX library**.
3. Select a neighboring item to bring it into focus. Open the center card to edit it. The arrows point from the source to its target. Narrow screens show the same path vertically.
4. Choose **Manage links** and pick another saved note, bookmark or document under **Links**. Press **Link**, close the editor and follow the new edge. The target shows the source under **Backlinks**. Remove an outgoing link from the source using its unlink button.
5. Try renaming an item. The relationship survives because each link stores IDs. Shared tags provide separate suggestions. Choosing a neighbor outside the current search or tag filter clears that filter.

Links save immediately, independently of text edits. Restoring an item's content keeps its current links. Deleting the item permanently removes all incoming and outgoing links. Reload to see changes made in another tab.

## Save a page from Chrome or Edge

Start the [local server](../README.md#build-and-run-cortex) on port 8030. The unpacked extension uses the same browser profile as the Cortex tab it opens. Sign in there or use a sample workspace.

1. Open your browser's extension manager. For local development, enable developer mode, choose **Load unpacked** and select the repository's [extension folder](../extension) containing `manifest.json`. There is no build step.
2. On a public HTTP or HTTPS page, click **Save to Cortex**. Check the preview and choose **Review in Cortex**.
3. Check the destination account and workspace. Edit the title and URL, add notes and tags, then choose **Save bookmark**. Cancel to discard the draft.
4. Repeat the capture in the same workspace. **Already saved** means Cortex kept the original entry and its notes. A different workspace can save the same address independently.

To try the review screen without installing an extension, open a [sample draft](http://127.0.0.1:8030/#capture?url=https%3A%2F%2Fnetworkx.org%2F&title=NetworkX+library) in a **new tab**. The NetworkX address is already in the sample library.

The popup requests only `activeTab`. It reads the title and URL after the user opens the popup. The app receives them in a URL fragment and clears it after reading. A refresh then discards the draft. The extension stores no credentials and Cortex never fetches the page. Keep this demo to public sample sources. URLs can contain sensitive query strings and fragments and may briefly appear in browser history. No page text, screenshots or selections are collected.

## API and failure cases

All members can read links. Owners and editors can [change links and capture bookmarks](07-collaboration.md). Paths are relative to `/api/workspaces/{workspace_id}`.

| Request | Behavior |
| --- | --- |
| `GET /links` | Returns directed pairs of `source_id` and `target_id` for this workspace. |
| `PUT /notes/{source_id}/links/{target_id}` | Creates one link. Repeating it returns 204. Self-links return 422. Missing and out-of-workspace endpoints return 404. |
| `DELETE /notes/{source_id}/links/{target_id}` | Removes this direction only. An absent edge also returns 204 in an authorized workspace. |
| `POST /captures` | Requires title, body and an HTTP(S) source URL. Tags are optional. Returns ID, title and `created`. A new bookmark returns 201 and a matching URL returns 200. |

The existing URL validator normalizes the host and default port. Query strings and fragments remain significant. Capture requests serialize on a workspace row to prevent simultaneous retries from creating duplicate bookmarks. Normal item creation still permits distinct notes about the same URL.

The interface loads one workspace's edge list on entering Connections or opening an existing item. It displays one hop at a time. For larger libraries, measure payload size and traversal latency before replacing the full edge list with paginated neighbor queries.

## Review after the build

Run the [test commands](../README.md#tests). The popup tests use a simulated Chrome tab. Verify installation and the real toolbar action in a browser profile separately.

For the interview walkthrough, draw A → B → C and C → B. Predict the incoming and outgoing sets at B, then delete C in a disposable workspace. Explain why both foreign keys include the workspace, how the reverse index supports backlinks and what another capture request sees while the first is saving.
