# Setup and troubleshooting

[Overview](../README.md) · [Engineering guide](engineering-guide.md) · [Deployment and recovery](10-local-release.md)

Start in the root of a fresh clone. The native Windows path matches the demo. Use a single database option per checkout. For a configured installation, launch the existing copy of **Start Cortex.cmd** to keep your current data. For an extracted ZIP, follow the [offline Windows instructions](windows-release.md).

## Dependencies

- Python 3.13 and uv for the backend. The [project manifest](../pyproject.toml) and [lockfile](../uv.lock) define the environment.
- Node.js 22 and npm for the static frontend build. The running app serves the exported files using FastAPI.
- PostgreSQL 17, through the Windows package below or Docker Compose. Use PowerShell 7 for these examples.
- A network connection for the first download of dependencies and any selected models. The running library and local inference use those local files.

```powershell
uv sync --locked
```

## Portable PostgreSQL on Windows

On Windows x64, start with no `.env` in this fresh checkout. Skip the npm install on later starts.

```powershell
npm.cmd install --prefix .local --ignore-scripts --no-audit --no-fund @embedded-postgres/windows-x64@17.12.0-beta.19
uv run --locked python local_db.py
```

[local_db.py](../local_db.py) starts PostgreSQL on `127.0.0.1:55432` and initializes `.local/data` on first launch. It creates an application role and writes a generated connection URL to `.env`. Preserve that file, `.local/admin.txt` and the data directory. The server uses exact scoring over normalized vectors stored as arrays.

## Docker database

Use the [Compose steps](../README.md#run-locally) in a separate checkout. The [development stack](../compose.yaml) runs the database with a named volume. The initialization SQL enables pgvector for a new volume. See the [database options](08-hybrid-search.md#database-options) before upgrading an existing one. Both development database choices default to port 55432.

## Optional model downloads

| Install | Function | Additional storage |
| --- | --- | --- |
| `uv run --locked python model_files.py` | MiniLM passage embeddings for semantic and hybrid search | About 24 MB |
| `uv run --locked python model_files.py --answers` | MiniLM plus FLAN-T5 Base for Ask | About 277 MB extra for FLAN-T5 |
| `.\install_reflection.ps1` on Windows x64 | Qwen3 4B Instruct and llama.cpp for Reflect and Conversations | Allow about 3 GB |

Run the second and third commands for the full demo. Downloads use pinned checksums. The Qwen setup is separate from the container image. The CPU path may take longer than the illustrated waits. See the [runtime and prompt limits](15-reflect.md).

## Start, check and stop

1. [Build the frontend and run Uvicorn](../README.md#build-and-run-cortex). Build again and restart the API whenever the frontend changes. Startup applies pending [SQL migrations](../migrations) in filename order. Back up a populated library before upgrades.
2. Check `http://127.0.0.1:8030/health/ready`. Open [Cortex](http://127.0.0.1:8030/) and [try the walkthrough](demo/README.md). [Tests](../README.md#tests) require a development database where the application role can create test schemas.
3. Stop Uvicorn with Ctrl+C. For the portable database use `uv run --locked python local_db.py stop`. For the development Compose database use `docker compose stop`.

| Symptom | First check |
| --- | --- |
| A much older interface opens | Confirm that `frontend/out/index.html` exists. In development the app otherwise falls back to the historical web editor. Rebuild and restart. |
| Port 55432 is busy or the helper reports an existing `.env` | Identify which database this installation already uses. Do not overwrite its credentials or remove its data. |
| A new item appears in Keyword but not Semantic | Check the indexing count, model setup and worker readiness. Allow the queue to drain. |
| Chat is unavailable while browsing works | Check the separate Qwen installation and available system memory. Run `.\.venv\Scripts\python.exe check_conversations.py` against a running Windows server to exercise a sample account. |
| Login recovery is unavailable | A recovery code must have been generated and saved while signed in. See [recovery](windows-release.md#conversations-and-recovery). |

## Package the Windows build

To build from a trusted Windows x64 checkout, finish the database, models and frontend steps. Use a standalone CPython 3.13 installation with PowerShell 7. On first setup pass its directory to `.\setup_runtime.ps1 -PythonHome <directory>`. The script copies Python and uv into `.local/runtime`. Later, `.\setup_runtime.ps1 -Offline` uses the populated dependency cache. Windows components and drivers remain host dependencies.

Build from a trusted directory with a fresh output path. Substitute a trusted SHA-256 digest in the verification command. The verifier runs bundled executables and creates a disposable cluster.

```powershell
.\.venv\Scripts\python.exe package_windows.py
$expected = Read-Host "Enter the trusted SHA-256 digest"
.\.venv\Scripts\python.exe verify_windows.py .local\releases\Cortex-0.19.0-windows-x64.zip --sha256 $expected
```

These private installation ZIPs contain binaries and model weights. Keep them out of source control. Review redistribution terms and packaging integrity separately before distributing a binary release.
