# Cortex

Cortex is a personal knowledge management project. This local prototype supports creating, reading, listing, editing, deleting and filtering notes.

**Use synthetic notes only.** One server process holds all notes in memory. Refreshing the page keeps saved notes. Restarting the process clears them. There are no accounts, access controls or backups. Keep the server on loopback and use one browser tab.

## Run locally

From the repository root with [uv](https://docs.astral.sh/uv/) installed, run the following in PowerShell. The project selects Python 3.13 and installs the dependencies pinned in `uv.lock`.

```powershell
uv sync --locked
uv run --locked uvicorn api:app --host 127.0.0.1 --port 8010
```

Open [Cortex](http://127.0.0.1:8010/) or the [interactive API docs](http://127.0.0.1:8010/docs). Stop the server with Ctrl+C.

## Try the demo

1. Choose **Try a sample note** and **Save note**. On a narrow screen, open the notes menu first.
2. Refresh the page. Change the title and save with Ctrl+S. Find the edited note by typing `maze` into the filter.
3. Clear the title and try to save. The editor should retain the body and show a validation message. Restore the title.
4. Create a second note with the same title and a different body. Select each note to verify their contents.
5. Delete the second test note. Verify the first is still available.

The editor uses a local substring filter over titles and bodies. The ranked PostgreSQL search baseline comes later. The browser loads all notes on startup. Refresh to see changes made by API clients. Reload any open tabs after restarting the server because integer IDs start over.

## Test

```powershell
uv run --locked python -m unittest -v
```

Each API test gets its own store. The tests do not touch notes in a running demo. GitHub Actions runs the same command on pushes and pull requests once the repository is hosted.

## Project guide

- [Roadmap, decisions and progress](docs/roadmap.md)
- [Notes behavior and review questions](docs/01-notes.md)
- [Python store](notes.py) and [HTTP API](api.py)
- [Browser editor](web/editor.js)

Keep credentials, private notes and document uploads out of Git.
