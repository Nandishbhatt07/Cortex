# Cortex

Cortex is a local personal knowledge library. Capture notes and bookmarks, organize them in private workspaces, and follow shared tags to related items. Search titles, tags, note text and source URLs with PostgreSQL full-text ranking. The current interface uses Next.js, React and TypeScript with a FastAPI backend and PostgreSQL storage.

**Local development only.** Run on loopback with synthetic data. Accounts control HTTP access. Anyone with access to the database or the local credentials can read the underlying notes. There is no account recovery, login throttling, or production deployment yet.

## Run locally

Run these commands from the repository root with [uv](https://docs.astral.sh/uv/) and Node.js 22 with npm installed. Choose one database setup. Both use port 55432. Keep the same database and configuration across restarts.

```powershell
uv sync --locked
```

### Option A · Docker Compose

Copy `.env.example` to `.env` **only for a fresh setup**. Set `POSTGRES_PASSWORD` to a random alphanumeric value. The local URL uses this variable. Start PostgreSQL 17 with its named volume.

```powershell
docker compose up -d --wait
```

Use `docker compose stop` to stop it with data intact.

### Option B · Portable PostgreSQL on Windows x64

This is the setup used for the local demonstration. It requires npm for the first download only. Skip the install command on subsequent runs.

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
uv run --locked uvicorn api:app --host 127.0.0.1 --port 8030
```

Open [Cortex](http://127.0.0.1:8030/) or the [interactive API](http://127.0.0.1:8030/docs). FastAPI serves the exported page and its assets on the same port as the API. Rebuild and restart after changing frontend code. Without a frontend build, FastAPI falls back to the v0.2 interface. Startup applies pending files in [migrations](migrations) in name order. Use Ctrl+C to stop the web app. The earlier demo on port 8010 used a separate in-memory store. Its notes are not imported automatically.

## Try the demo

1. Choose **Explore a sample library** if signed out. Under **Connections**, select **Graph traversal** and follow **NetworkX library**. The shared tag explains the connection. Switch back to **Library**.
2. Choose **Add item**. Enter a title, a source URL and the tags `research, graphs`. Save, then check **Bookmarks**. Cortex stores the URL without downloading the page.
3. Choose **New workspace** in the sidebar. Switch back to **Research lab** to find the saved item.
4. Search for `graphs OR databases`. Combine **Bookmarks** and **#graphs**, then clear the search. Try `"graph traversal"` for a phrase match.
5. Restart the web app and reload the page. Verify that your saved item is still there.

Demo sessions are temporary. Signing out ends access to that sample library. Demo accounts older than a day are removed on a subsequent sign-in or session creation. To keep a library, sign out and choose **Create a local account**. Use 3–32 letters, numbers or underscores for the username and 12–128 characters for the password. Registered accounts retain their workspaces after sign-out. Sessions expire after 24 hours.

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
- [Ranked search, API and benchmark](docs/04-search.md)
- [Browser library demo and review](docs/03-frontend.md)
- [Private workspaces and review questions](docs/02-workspaces.md)
- [Original note exercise](docs/01-notes.md)

The browser still loads the active workspace for browsing. Search queries use the PostgreSQL index and return ranked pages. Run `uv run --locked python benchmark_search.py` to repeat the synthetic search benchmark. Document processing, explicit graph edges and AI retrieval remain on the roadmap.
