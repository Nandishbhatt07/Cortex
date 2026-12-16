# Documents and version history

## Local demonstration

Start the [local app](../README.md#build-and-run-cortex) and open a sample workspace. Use small synthetic files from a trusted source. To create two distinct inputs in PowerShell, run the following from the project root. Create the `.local` directory first if using Docker on a fresh checkout.

```powershell
'Find the heliotrope experiment.' | Set-Content -Encoding utf8 -LiteralPath .local/first.md
'Repeat the amethyst experiment.' | Set-Content -Encoding utf8 -LiteralPath .local/second.txt
```


1. Choose **Import** and select `first.md`. Start the import. Close the dialog during processing or wait for **Open document**. Search for `heliotrope`.
2. Open the result, add a tag and save. Reopen it and choose **Upload new version**. Select `second.txt` and choose **Upload version**. The title and tag stay in place. Check that only `amethyst` matches this document.
3. Open **Version history**. Preview the most recent entry with `first.md` and download it. Choose **Restore version**. Search again for both terms. The original text and file should return. The replacement should now appear in history.
4. Try importing an empty file or a PDF containing only a scanned image. Verify the error and check that the library remains unchanged.

## What Cortex stores

Cortex accepts one nonempty file per request, up to 5 MiB. Use UTF-8 TXT or Markdown, or an unencrypted PDF of at most 100 pages. The parser limits extracted text to 100,000 characters and runs with a 25-second timeout. Scans require external OCR. Mixed PDFs may yield only the text already present. Markdown appears as plain text.

The file link downloads the original bytes. Edits change the searchable copy. **Upload new version** replaces that copy with freshly extracted text. The previous text, tags, title, source URL and file reference are captured before each update. This also applies to notes and bookmarks. History starts at the first edit after migration. Restoring creates another history entry. Deleting an item permanently removes its versions and attached files.

The queue and files live in PostgreSQL. Each FastAPI process starts a polling worker. A claim lasts 60 seconds. A new attempt can reclaim abandoned work, and its attempt number prevents a stale worker from publishing. Three interrupted attempts exhaust the retry budget. Invalid files fail immediately and their bytes are cleared. A replacement fails if the item changed after submission. Review the new state before trying again.

Initial imports with identical bytes reuse the existing job within a workspace, even after a rename. Opening that job shows the current item. Replacing an existing file uses the target and its update time for deduplication. Uploading the current file again as a replacement returns HTTP 409.

## API

All reads require [workspace access](07-collaboration.md). Uploading or restoring requires an editor or owner. Paths below are relative to `/api/workspaces/{workspace_id}`.

| Request | Result |
| --- | --- |
| `POST /documents` | Send raw file bytes with `Content-Type: application/octet-stream` and a percent-encoded `X-Filename` header. Optional `?replace={note_id}` targets an existing document. Returns HTTP 202 and job metadata. |
| `GET /documents` | Ten latest imports for this workspace. |
| `GET /documents/{job_id}` | Job state, attempt count, filename, item ID and any error. States are `queued`, `running`, `ready` and `failed`. |
| `GET /notes/{note_id}/file` | Download the current file. Use `?version={version_id}` for an earlier file. |
| `GET /notes/{note_id}/versions` | Earlier versions, newest first. |
| `GET /notes/{note_id}/versions/{version_id}` | Preview a snapshot. |
| `POST /notes/{note_id}/versions/{version_id}/restore` | Restore the snapshot and return the updated item. |

Use [ranked search](04-search.md) with `kind` set to `document` to restrict results to current documents. Older versions are available through history.

## Limits and review

File parsing runs in a subprocess with a deadline. There is no enforced memory quota, malware scanning or hardened parser sandbox. Keep this release local. History and stored originals grow with usage. The [current library](19-browsing.md) requests paged previews and loads full text when an item opens.

For the later walkthrough, predict what should happen if a worker stops just after claiming an upload. Run `uv run --locked python -m unittest -v test_api.LibraryTests.test_document_interruption_reclaim_and_duplicate` and trace the attempts. Explain why two workers can extract the same file but only one can publish it. What would have to change to store the files in object storage and queue jobs in Redis?
