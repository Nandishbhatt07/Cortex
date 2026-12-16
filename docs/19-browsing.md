# Browsing large workspaces

## User workflow

Open Library and use Next and Previous. Narrow results by type, tag or private pin, or change the sort to Title A–Z. Each change starts a new traversal. Today loads short previews, ten pending tasks and ten rows per review section at a time. Each prior date has its own navigation. When the editor opens, it reads the current full text. The title or exact #ID field above a large link picker can find items outside the recent choices.

## Decision 019 · Cursor pagination and journal projection

**Problem.** Rendering only 40 cards still transferred every note and scanned every body on login. Numbered pages using offsets would let new entries near the beginning shift later pages, duplicating or skipping entries.

**Library.** POST `/api/workspaces/{workspace_id}/browse` with `{"kind":"all","sort":"date","limit":40}`. Supply the returned `next` object as `after` with the same filters. A null cursor ends the traversal. The default is 40, with a maximum of 60. The API returns `items`, `total` and `next`. Each row carries up to 360 characters of preview. The editor always uses GET `/notes/{id}` for content and its revision. The client keeps the previous cursors in memory. It cancels obsolete reads and resets on filter changes. An empty page after deletion returns to the beginning.

Recent order uses descending (updated_at, id). Alphabetical order uses ascending (lower(title), id) under the database collation. The indexes match those orders. Duplicate titles and equal timestamps remain addressable. A deleted cursor item does not have to be looked up. Optional filters are `kind` (all, note, bookmark, document), `pinned`, normalized `tag`, and `day` with a time `zone`. Every request checks the session and current grant. A cursor only describes a sort position. Rows and exact total share a PostgreSQL statement snapshot. Subsequent requests use fresh snapshots, so edits that change a sort key or filter can move a row between pages. Choose the view again to refresh from the top. The older GET `/notes` returns the same list shape in batches of 40 by default, accepts `limit` up to 100 and `offset`, and signals continuation through `X-Has-More`. Update any clients that used a single call for bulk export.

**Journal.** POST `/overview` with the browser's local date and time zone. A transaction-local PostgreSQL setting handles calendar boundaries. Counts, tag frequencies, week activity, personal reviews, pins and weekly patterns cover the authorized workspace. The bounded entries for each section include previews only. The database maintains a projection of open Markdown tasks on note writes. Migration 010 backfills existing tasks and adds title and tag indexes. Completing a task fetches the full source, checks the line and revision, preserves line breaks and submits the original precondition. Conflicts leave concurrent edits intact. Documents and bookmarks are excluded. This trades a little more work on writes and a one-time migration for eliminating repeated body scans on journal visits.

**Graph.** Editors request only the selected item's links, neighbors, recent candidates and related items. POST `/targets` looks up older titles or IDs. Opening Connections explicitly still loads workspace-wide metadata and edges. The picker limits its option list and supports filtering. Full graph size, distinct tags and exact counts still grow with the library. Search retains its separate ranked pagination. Neither this test nor these changes establish a throughput target for semantic search or the language model.

## Reproduction

Use the local database, Python environment, built frontend and optional Chromium dependencies described in [the journal checks](18-journal.md). Run these commands in the repository root. Both checks create a fresh random PostgreSQL schema and remove it on exit. They do not seed the user's library.

```powershell
.\.venv\Scripts\python.exe -E -s -m unittest test_browsing
.\.venv\Scripts\python.exe -E -s benchmark_browsing.py --size 10000 --rounds 20
.\.venv\Scripts\python.exe -E -s check_browsing.py
```

The benchmark uses 10,000 synthetic text notes, 31 recurring tags and 500 open tasks. Each note contains 32 repetitions of a short sentence. IDs increase with age. Measurement uses FastAPI TestClient, authentication, local PostgreSQL and JSON serialization. Workers are off. The baseline route reproduces the 0.18 list query and response model only inside the benchmark. Two warm-ups per case precede 20 measured iterations, with one request at a time. The p95 uses nearest rank. These are local measurements of uncompressed JSON and request duration, excluding network transfer, rendering, startup, migrations and inference.

Windows 11 build 26300, Python 3.13.18, PostgreSQL 17.12. Measured on the 0.19 development tree based on `3363d16`. The benchmark and server changes are recorded in `537a728`. The original middle-page check assumed descending IDs and failed before measurement. The corrected check verifies the next older ID in the generated dataset. All timed requests succeeded.

| Operation | Response bytes | Median ms | p95 ms |
| --- | ---: | ---: | ---: |
| 0.18 full collection | 13,416,114 | 294.47 | 389.40 |
| Today | 4,314 | 128.97 | 229.08 |
| First 40 | 21,375 | 95.81 | 204.93 |
| 40 after position 5,000 | 21,475 | 94.73 | 200.34 |
| Alphabetical first 40 | 21,358 | 89.97 | 199.87 |
| Tag filter | 21,405 | 89.02 | 198.49 |

The Chromium workflow checks the actual exported UI with another 10,000 notes. It verifies a persisted task from page two, forward and backward browsing, changing order, pinning, editing beyond the preview, linking to the oldest item by title, reopening it and removing the last pin. It rejects calls to the full-body list route.

**Interview prompt** — If two readers edit titles while a third browses alphabetically, what consistency can a stateless cursor provide? What would you change for a repeatable export?
