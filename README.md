# Cortex

**Local AI reflection on Windows** — Open **Ask Cortex → Reflect** and choose **All workspaces I own** to compare writing across libraries. For a fresh install, run `.\install_reflection.ps1` in PowerShell after the normal setup. [Read the model setup, limits and live check](docs/15-reflect.md).

Cortex is a personal second brain for capturing what you notice, following up on commitments and connecting new thoughts with earlier work. Start in [Today](docs/14-daily-memory.md). Write a thought, include a task or a #tag, choose links and set a private review date. Return to unfinished tasks and earlier ideas. Search by keyword or meaning, gather passages across your writing and save your own conclusion as a linked note.

**Local release.** After setup on Windows, double-click **Start Cortex.cmd** to start the existing portable database and app. Open [Cortex](http://127.0.0.1:8030/). Keep the terminal open. Create a local login for ongoing use or use **Keep this library** in a temporary sample session. Use a unique password. Stay on loopback and avoid sensitive material. Set up **Account recovery** while signed in. Store the single-use code privately. This release stays local. Database and backup access exposes underlying content.

For the checked local release, see [deployment and recovery](docs/10-local-release.md). The portable app listens on port 8030. The optional release container uses 8040 and a separate database. Check [readiness](http://127.0.0.1:8030/health/ready) for the running API version.

## Conversations

Open **Conversations** for saved private chats. Choose **General** for offline questions or **My notes** for workspace answers with quotes. Review the [limits and account recovery instructions](docs/windows-release.md#conversations-and-recovery). Run `.\.venv\Scripts\python.exe check_conversations.py` against the running Windows server for a live check using a sample account.

## Large libraries

Cortex 0.19 loads 40 previews at a time, reads the full item on open and pages journal tasks and reviews. [Read the pagination contract, migration notes and 10,000-memory benchmark](docs/19-browsing.md). Integrations using GET `/notes` should follow the `X-Has-More` header and advance the offset or migrate to the cursor API.

## Journal and availability

[Writing, private pins and shortcuts](docs/windows-release.md#a-quieter-place-to-write) are available in version 0.18. See [the interface checks](docs/18-journal.md) for the local browser test and performance measurements.

Open **Today** to browse by last edit date, revisit an older memory or resume a quick note after a refresh. The [Windows guide](docs/windows-release.md#day-to-day-operation) covers draft privacy and connectivity. The manual launcher runs on this computer while it is awake. No Windows sign-in task is installed.

## Private Windows release

Use the [offline installation guide](docs/windows-release.md) for an existing release ZIP. The archive starts a new database. To retain the current library, run **Start Cortex.cmd** from the original project folder.

To build from a trusted Windows x64 checkout, complete the frontend, database and model setup below, including Reflect. Use a standalone CPython 3.13 installation and PowerShell 7. On first setup pass its directory to `./setup_runtime.ps1 -PythonHome <directory>`. The script copies Python and uv into `.local/runtime`. On subsequent runs use `./setup_runtime.ps1 -Offline` with the populated local dependency cache. The launcher uses the project's virtual environment, excludes user Python paths and puts temporary files in `.local/tmp`. Windows components and drivers still depend on the host. Git and Node.js are build tools.

From a clean, trusted build directory with a current frontend export, build and test the archive before distribution. Use a fresh output path per version. The smoke test executes bundled binaries and creates a disposable PostgreSQL cluster. Use only your own trusted archive and digest.

```powershell
.\.venv\Scripts\python.exe package_windows.py
.\.venv\Scripts\python.exe verify_windows.py .local\releases\Cortex-0.19.0-windows-x64.zip --sha256 <trusted-digest>
```

## Run locally

Run these commands from the repository root with [uv](https://docs.astral.sh/uv/) and Node.js 22 with npm installed. Choose one database setup. Both use port 55432. Keep the same database and configuration across restarts.

```powershell
uv sync --locked
uv run --locked python model_files.py --answers
```

The second command downloads and verifies MiniLM for retrieval (about 24 MB) and FLAN-T5 for answers (about 277 MB) under `.local/`. Both run locally on the CPU. Omit `--answers` to install only the retrieval model. Keyword search works without either download. Tests that require missing models will skip.

### Option A · Docker Compose

Copy `.env.example` to `.env` **only for a fresh setup**. Set `POSTGRES_PASSWORD` to a random alphanumeric value. The local URL uses this variable. Start PostgreSQL 17 with the pgvector image and its named volume. Fresh databases enable the extension automatically. See [existing volume setup](docs/08-hybrid-search.md#database-options) if upgrading.

```powershell
docker compose up -d --wait
```

Use `docker compose stop` to stop it with data intact.

### Option B · Portable PostgreSQL on Windows x64

This is the setup used for the local demonstration. It supports all three modes using exact scoring on PostgreSQL arrays. It requires npm for the first download only. Skip the install command on subsequent runs.

```powershell
npm.cmd install --prefix .local --ignore-scripts --no-audit --no-fund @embedded-postgres/windows-x64@17.12.0-beta.19
uv run --locked python local_db.py
```

The helper initializes `.local/data`, creates an application role and writes a generated connection URL to `.env`. Keep `.env` and `.local/` private and out of Git. Removing the data directory destroys this library. Stop the database with `uv run --locked python local_db.py stop` after stopping the web app.

### Build and run Cortex

Build the static frontend before starting the API. Run these commands from the repository root.

```powershell
Push-Location frontend
npm.cmd ci --ignore-scripts
npm.cmd run build
Pop-Location
uv run --locked uvicorn api:app --host 127.0.0.1 --port 8030 --no-access-log --no-proxy-headers
```

Open [Cortex](http://127.0.0.1:8030/) or the [interactive API](http://127.0.0.1:8030/docs). FastAPI serves the exported page and its assets on the same port as the API. Rebuild and restart after changing frontend code. Without a frontend build, FastAPI falls back to the v0.2 interface. Startup applies pending files in [migrations](migrations) in name order. Use Ctrl+C to stop the web app. The earlier demo on port 8010 used a separate in-memory store. Its notes are not imported automatically.

## Try the demo

For everyday use, start with [the daily journal walkthrough](docs/14-daily-memory.md). The optional seeded library below is useful for reproducing test cases.

1. Choose **Explore a sample library** if signed out. Under **Connections**, select **Graph traversal** and follow **NetworkX library**. New sample workspaces include this link. Use **Manage links** to add your own. Switch back to **Library**.
2. Choose **Add item**. Enter a title, a source URL and the tags `research, graphs`. Save, then check **Bookmarks**. Cortex stores the URL without downloading the page.
3. Choose **New workspace** in the sidebar. Switch back to **Research lab** to find the saved item.
4. Search for `graphs OR databases`. Combine **Bookmarks** and **#graphs**, then clear the search. Try `"graph traversal"` for a phrase match. For a paraphrase, enter `how to get through a labyrinth` and compare **Keyword**, **Semantic** and **Hybrid**. Allow the background worker to finish indexing new items.
5. Choose **Import** to add a trusted text-based PDF, UTF-8 text file or Markdown file up to 5 MiB. Search for a phrase from the document. Open the item and choose **Upload new version**, then use **Version history** to restore the original. [Try the two-file demo](docs/05-documents.md).
6. Try the [browser extension and bookmark review](docs/06-links-and-capture.md#save-a-page-from-chrome-or-edge). Repeat a capture to see how Cortex handles duplicate URLs.
7. On a registered local account, use **Sharing & invitations** in the sidebar to invite another local username. See the [two-account walkthrough and permission matrix](docs/07-collaboration.md).
8. In **Research lab**, choose **Ask Cortex** and try *Which search methods should I compare in a maze?* Open the **Graph traversal** citation and check the highlighted passage. Then ask *Who invented graph traversal?* The sample library has no evidence for that question.
9. In **Ask Cortex**, enter *How do I start building a knowledge map? How many questions should I collect for the retrieval experiment?* Compare the answer about starting a knowledge map with the number of questions to collect for the retrieval experiment. Open the second citation and choose **Back to answer**.
10. In **Library**, choose the graph icon on **NetworkX library**. Compare **By meaning** with **Shared tags**. Once indexed, **Building a knowledge map** should appear under **By meaning** if the two items are unlinked. Choose **Link**, check the new neighbor, then remove it under **Manage links** to restore the sample graph.
11. [Try a follow-up and change the underlying note](docs/13-follow-ups.md). Restart the web app and reload the page. Verify that your saved item is still there.

Demo sessions are temporary. Signing out ends access to that sample library. Demo accounts older than a day are removed on a subsequent sign-in or session creation. To keep your current workspaces and their contents, choose **Keep this library** in the sidebar before signing out. To start with a new, empty library, choose **Create a local account** on the sign-in page. Use 3–32 letters, numbers or underscores for the username and 12–128 characters for the password. Registered accounts retain their workspaces after sign-out. Sessions expire after 24 hours.

## Tests

With PostgreSQL running and the frontend built, check the TypeScript, React components and API.

```powershell
Push-Location frontend
npm.cmd run check
npm.cmd test
Pop-Location
uv run --locked python -m unittest -v
```

Integration tests use a randomly named schema and remove it after the run. Use a development database with permission to create schemas. The workflow provisions a separate PostgreSQL service in GitHub Actions.

## Project guide

- [Roadmap and engineering decisions](docs/roadmap.md)
- [Daily writing, tasks, review and connected reflections](docs/14-daily-memory.md)
- [Follow-up questions, permanent local accounts and live verification](docs/13-follow-ups.md)
- [Suggested connections and passage ranking](docs/12-suggested-connections.md)
- [Compare sources and ask two questions](docs/11-compare-sources.md)
- [Local releases, backup, rollback and HTTP measurements](docs/10-local-release.md)
- [Ask Cortex, citations and limitations](docs/09-grounded-answers.md)
- [Semantic search, hybrid ranking and held-out evaluation](docs/08-hybrid-search.md)
- [Workspace collaboration and access control](docs/07-collaboration.md)
- [Knowledge graph, backlinks and browser capture](docs/06-links-and-capture.md)
- [Document processing, downloads and history](docs/05-documents.md)
- [Ranked search, API and benchmark](docs/04-search.md)
- [Browser library demo and review](docs/03-frontend.md)
- [Private workspaces and review questions](docs/02-workspaces.md)
- [Original note exercise](docs/01-notes.md)

The browser still loads the active workspace for browsing. Keyword search uses the PostgreSQL full-text index, and semantic retrieval scores eligible passages. Run `uv run --locked python benchmark_search.py` for the original lexical baseline or `uv run --locked python benchmark_hybrid.py` to compare all three modes. The document and embedding workers start with FastAPI and use PostgreSQL for their queues. Use `uv run --locked python benchmark_load.py` to exercise authenticated HTTP requests with one and four clients. Public deployment is deferred.
