<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="web/cortex-ink.svg">
    <img src="web/cortex.svg" width="246" alt="Cortex">
  </picture>
</p>

<h1 align="center">Cortex · A personal second brain</h1>

<p align="center">
  Capture a thought, connect it to earlier work, and check the evidence behind a decision.
</p>

<p align="center">
  <a href="https://github.com/Nandishbhatt07/Cortex/releases/download/demo-0.19.0/Cortex-GitHub-compact.mp4">Download the 3-minute demo (MP4, 9 MB)</a> ·
  <a href="#run-locally">Run locally</a> ·
  <a href="docs/engineering-guide.md">How it works</a> ·
  <a href="#measurements">Benchmarks</a> ·
  <a href="docs/roadmap.md">Roadmap</a>
</p>

**Cortex 0.19.0** is a personal knowledge manager for a trusted local machine. It combines a daily journal, document library, connected notes and an optional local AI assistant. The Windows build runs on loopback. Cloud hosting and public deployment are still open work.

## Try the demo

[Run the example locally](docs/demo/README.md#repeat-the-experiment) or [explore the built-in sample library](docs/demo/README.md#explore-the-built-in-sample-library).

**Would you study at 7 AM or 8 PM?** In the [recorded browser session](https://github.com/Nandishbhatt07/Cortex/releases/download/demo-0.19.0/Cortex-GitHub-compact.mp4), a new user records two practice sessions in one workspace and Friday’s availability in another. Cortex recommends the morning slot, links both sources and lets the user turn the decision into a task.

<p align="center">
  <a href="https://github.com/Nandishbhatt07/Cortex/releases/download/demo-0.19.0/Cortex-GitHub-compact.mp4"><img src="docs/demo/reflection.jpg" width="700" alt="Cortex compares the morning and evening practice results and cites the practice log and Friday schedule."></a>
</p>

At **2:00**, the user changes the evening count from two to five. Cortex flags the old chat response. When asked again, it answers **5** with the updated passage. [View all chapters and reproduce the demo](docs/demo/README.md). The recording uses sample data and shortens model waits.

## What you can do

| Workflow | How it works |
| --- | --- |
| [Capture and revisit](docs/14-daily-memory.md) | Write a quick note, add tags and tasks, pin an item, or choose a private review date. Today surfaces unfinished work and weekly patterns. |
| [Build a library](docs/05-documents.md) | Import Markdown, text and text-based PDFs in the background. Review earlier revisions and restore a version. |
| [Connect ideas](docs/06-links-and-capture.md) | Capture a bookmark with the browser extension, follow backlinks and choose which suggested relationships to keep. |
| [Find a passage](docs/08-hybrid-search.md) | Use full-text search for exact terms, semantic search for paraphrases, or hybrid ranking for both. |
| [Question the evidence](docs/engineering-guide.md#which-ai-mode-should-i-use) | Gather passages, extract a quote, compare your own workspaces or continue a saved conversation. Open the original source to check a claim. |
| [Collaborate locally](docs/07-collaboration.md) | Invite another local account as a viewer or editor. Owners control access. Chats, pins and review dates belong to each reader. |

## Architecture

```mermaid
flowchart LR
    E[Browser extension] -->|Review a bookmark| UI[React and TypeScript]
    UI -->|Same-origin HTTP| API[FastAPI]
    API -->|Reads and transactions| DB[(PostgreSQL)]
    DB -->|Pending jobs| W[Document and embedding workers]
    W -->|Text and vectors| DB
    API -->|Retrieve and verify| AI[Local model inference]
    W -->|Encode passages| ML[MiniLM]
```

Next.js exports the browser app. FastAPI serves it and the API from one origin. PostgreSQL stores the library, sessions, revision history, graph edges and worker queues. The portable build scores vectors using PostgreSQL arrays. The Docker database supports pgvector. [Trace a request through the code](docs/engineering-guide.md).

## Run locally

**Already configured on Windows?** Run **Start Cortex.cmd** in your existing installation, keep its terminal open and visit [Cortex](http://127.0.0.1:8030/). Starting a new installation creates a separate library. [Windows operation and account recovery](docs/windows-release.md).

**Fresh checkout** · Use Python 3.13, [uv](https://docs.astral.sh/uv/), Node.js 22 and npm. These PowerShell commands use Docker Compose for PostgreSQL 17. For the native Windows database, follow the [portable setup](docs/setup.md#portable-postgresql-on-windows) instead of creating a Docker `.env`. Both options use port 55432.

```powershell
git clone https://github.com/Nandishbhatt07/Cortex.git
Set-Location Cortex
uv sync --locked
if (Test-Path .env) {
    throw "Keep the existing database configuration. See docs/setup.md."
} else {
    Copy-Item .env.example .env
}
```

Set `POSTGRES_PASSWORD` in the new `.env` to a random alphanumeric value. Keep the file private.

```powershell
docker compose up -d --wait
```

### Build and run Cortex

The development server below supports writing, tasks and keyword search without model downloads. The Windows release launcher checks for both CPU models at startup. For semantic search and quoted answers, run `uv run --locked python model_files.py --answers`. To reproduce the AI walkthrough on Windows x64, also run `.\install_reflection.ps1` for [Qwen3 and llama.cpp](docs/15-reflect.md). Allow about 3 GB for that optional installation.

```powershell
Push-Location frontend
npm.cmd ci --ignore-scripts
npm.cmd run build
Pop-Location
uv run --locked uvicorn api:app --host 127.0.0.1 --port 8030 --no-access-log --no-proxy-headers
```

Open [the journal](http://127.0.0.1:8030/), [API docs](http://127.0.0.1:8030/docs) or [readiness](http://127.0.0.1:8030/health/ready). Create a local account or explore a temporary sample library. Stop Uvicorn with Ctrl+C. For the Docker database, `docker compose stop` keeps the volume intact. [Setup, packaging and troubleshooting](docs/setup.md).

## Measurements

| Experiment | Result | Scope |
| --- | --- | --- |
| [Browsing 10,000 notes](docs/19-browsing.md) | The first 40 previews used 21,375 bytes vs. 13,416,114 bytes for the old full response. | Local PostgreSQL and FastAPI TestClient. Different response contents, 20 timed requests per case. |
| [Finding a known item](docs/08-hybrid-search.md) | Keyword found 10/20 targets in the first five results. Semantic and hybrid each found 18/20. | 20 positive queries, 2 negative controls and 1,020 synthetic items. |
| [Search latency](docs/hybrid-baseline.json) | Median 97 ms keyword, 149 ms semantic, 160 ms hybrid. | One client, portable array scoring, no network or language generation. |

These are separate local experiments. In the small retrieval set, hybrid tied semantic on hit rate and cost more time. Larger, independent evaluations are still needed.

## Tests

[![Cortex tests](https://github.com/Nandishbhatt07/Cortex/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/Nandishbhatt07/Cortex/actions/workflows/tests.yml)

Run from the repository root with a development database and the frontend build in place. The database tests use disposable schemas. Some model-specific tests require the optional downloads.

```powershell
Push-Location frontend
npm.cmd run check
npm.cmd test
Pop-Location
uv run --locked python -m unittest -v
```

The [GitHub Actions workflow](.github/workflows/tests.yml) defines frontend checks, PostgreSQL integration tests and a container release exercise. See [local verification and outstanding work](docs/roadmap.md#progress-log) for the evidence available so far.

## Privacy and deployment

- Keep Cortex on `127.0.0.1`. Anyone with filesystem or database access may read library content, original documents, conversations and backups.
- Model inference runs locally after setup. Reflect selects **up to 12 items**. It can miss relevant material or draw a wrong conclusion. Check the cited text.
- Keep `.env`, `.local/`, models, database dumps and installation archives outside Git. Use [backup and recovery instructions](docs/10-local-release.md) before a migration.
- [Container release files](compose.release.yaml) target a separate loopback installation. Check the [latest CI run](https://github.com/Nandishbhatt07/Cortex/actions/workflows/tests.yml) for build and recovery results. Public hosting and production-scale load validation remain open.
