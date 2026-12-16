# Local release and recovery

Cortex runs on loopback. The recovery measurements and load baseline below were recorded on 0.10.0. There is no public endpoint or cloud account involved. The native Windows installation is the verified path. The container files below are prepared for a separate local installation. Docker and WSL were unavailable on the development machine. Container startup and the remote workflow still need verification.

## Run the checked release

Start with the [local setup](../README.md#run-locally), including the frontend build and both model downloads. With PostgreSQL running, use a fresh PowerShell session in the repository root. Stop the earlier API with Ctrl+C before binding the same port.

```powershell
$env:CORTEX_RELEASE = "1"
uv run --locked uvicorn api:app --host 127.0.0.1 --port 8030 --no-access-log --no-proxy-headers
```

Release mode requires an exported browser app and loads both verified models before migrations. The ordinary development command allows keyword-only installations. Use a separate terminal for tests and benchmarks so they use their default settings.

| Check | Expected response | Interpretation |
| --- | --- | --- |
| [Liveness](http://127.0.0.1:8030/health/live) | 200, live and version | HTTP process responds independently of PostgreSQL |
| [Readiness](http://127.0.0.1:8030/health/ready) | 200, ready and version | Configured worker threads are alive and the library view is readable |
| Readiness during a dependency failure | 503, unavailable | Check the PostgreSQL service and worker logs before routing work here |

From 0.15.0 each background worker must complete its first successful queue check and report progress within the last 120 seconds. An idle poll counts. A live but stalled worker causes HTTP 503 until it recovers. This does not prove that a specific job succeeded. Check a small document import and a sample question after upgrades. Request logs include route template, method, status and elapsed milliseconds. Successful probes are omitted. The launch command disables Uvicorn's raw access log. Treat diagnostic logs as private.

## Separate Compose installation

Use a Docker host with Linux x86-64 containers and Compose. The release uses a different project, named volume, port and credentials from the development stack. The database has no host port. The app uses a non-superuser database role, a non-root process and a read-only root filesystem. Model files download during the image build. The build context excludes local data and credentials.

1. Copy `.env.release.example` to `.env.release` once. Supply two different random hexadecimal passwords. Generate each with `uv run --locked python -c "import secrets; print(secrets.token_hex(32))"`. Keep this file private. Initialization runs on a fresh database volume. Editing the file later does not rotate existing database passwords.
2. Set a distinct image tag per release. Run from a clean checkout.

```powershell
$env:CORTEX_TAG = git rev-parse HEAD
docker compose --env-file .env.release -f compose.release.yaml config --quiet
docker compose --env-file .env.release -f compose.release.yaml up -d --build --wait --wait-timeout 180
Invoke-RestMethod http://127.0.0.1:8040/health/ready
```

3. Open [the separate demo](http://127.0.0.1:8040/) in a separate browser profile. Cookies are scoped by host and can otherwise collide with the app on port 8030. Verify sign-in, hybrid search and the sample question in the [answer guide](09-grounded-answers.md).
4. Use `docker compose --env-file .env.release -f compose.release.yaml stop` to retain the database volume.

The [workflow](../.github/workflows/tests.yml) runs the Compose smoke check after tests. A version tag beginning with `v` also produces a compressed application image artifact labeled with the Git commit. This does not start a remote deployment. Use `docker image load -i cortex.tar.gz` on the target host, use the matching checkout and set `CORTEX_TAG` to the artifact's full commit hash. Start with `--no-build` in place of `--build`. Keep the previous working image available.

## Save and recover a database

The [backup utility](../backup.py) uses [PostgreSQL custom archives](https://www.postgresql.org/docs/17/app-pgdump.html) and [transactional restore](https://www.postgresql.org/docs/17/app-pgrestore.html). Install matching PostgreSQL 17 clients on PATH. On Windows the utility also recognizes `.local/pg-tools/pg_dump.exe` and `pg_restore.exe` with their supporting libraries. The local rehearsal used [EDB binaries](https://www.enterprisedb.com/download-postgresql-binaries) verified against the [17.12 checksum](https://get.enterprisedb.com/postgresql/postgresql-17.12-4-windows-x64-binaries.zip.sha256).

The native commands apply to the database identified by the current `DATABASE_URL`. Verify the intended installation before starting. The tool requires explicit host, port, dbname and user. It accepts password and sslmode. Use one dedicated database per installation. Archives include accounts, password hashes, notes, files, history, links, search data and memberships. Rows in `public.sessions` are excluded. Store the archive encrypted and offline with the digest separately. A digest only checks integrity. Restore archives from a trusted source because restore executes SQL.

```powershell
$archive = ".local/backups/cortex-$(Get-Date -Format yyyyMMdd-HHmmss).dump"
$digest = uv run --locked python backup.py save $archive
if ($LASTEXITCODE -ne 0) { throw "Backup failed" }
$digest
```

Use a **fresh empty PostgreSQL database** for recovery. Provision its owner and, if previously enabled, the vector extension and appropriate schema permissions first. Configure `CORTEX_RESTORE_URL` privately in the recovery shell. Leave `DATABASE_URL` pointing to the original until verification. If recovering in a fresh terminal, set `$archive` and `$digest` from the saved path and trusted digest.

```powershell
uv run --locked python backup.py restore $archive --sha256 $digest
if ($LASTEXITCODE -ne 0) { throw "Restore failed" }
```

The tool rejects an existing archive path, a checksum mismatch and nonempty target databases. For the isolated Compose database, use the database service's clients inside its network. For example, create a fresh snapshot with the following commands. Keep the resulting file private and transfer it to protected storage.

```powershell
$name = "cortex-$(Get-Date -Format yyyyMMdd-HHmmss).dump"
docker compose --env-file .env.release -f compose.release.yaml exec -T db pg_dump -U cortex -d cortex -Fc --exclude-table-data=public.sessions -f "/tmp/$name"
if ($LASTEXITCODE -ne 0) { throw "Backup failed" }
docker compose --env-file .env.release -f compose.release.yaml cp "db:/tmp/$name" ".local/$name"
if ($LASTEXITCODE -ne 0) { throw "Archive copy failed" }
Get-FileHash ".local/$name" -Algorithm SHA256
```

For a database cutover, pause writes first. Validate the restored database with a separate app process and isolated browser profile. Check a fresh login, an old session rejection, a file download, an earlier note revision and a search. Confirm recovery-point expectations before switching connections. Changes since the snapshot require reconciliation. Keep the original database available until recovery is accepted. Scheduled and off-machine backups remain future work.

## Rehearse failure and rollback

Run `uv run --locked python rehearse.py` from the Windows portable setup with the PostgreSQL client binaries, MiniLM and Git history including `3363d16`. The drill creates an independent password-protected local cluster under `.local/`, uses two temporary databases and removes them on exit. It exercises refusal paths, restores a synthetic note and document, verifies history, file bytes, search and session exclusion, then runs the previous API in a separate Python interpreter. The current API must read an edit made by that older API.

The local drill produced a 37,525-byte archive in 0.227 seconds. Restore took 0.277 seconds. These timings cover a tiny synthetic archive and exclude provisioning and validation. This was an API compatibility check using the current Python dependencies. Container and frontend rollback remain untested.

The 0.16.0 rehearsal restored synthetic data and ran the 0.15.0 API from commit 49fb668. The older API read and edited the restored note, and the current API read that edit. The test uses current Python dependencies for both API revisions. It does not replace validation of a previous binary on the target machine.

For version 0.19.0, take a backup and pause writes while migration 010 builds the title and tag indexes and backfills open tasks. Roll the frontend and API back together if needed. Leave the trigger, projection and indexes installed. The 0.19.0 drill saved a 55,236-byte synthetic database in 0.378 seconds and restored it in 0.564 seconds. The 0.18.0 API at `3363d16` edited the restored note and 0.19.0 read that edit.

The 0.18.0 rehearsal saved a 51,770-byte synthetic database in 0.403 seconds and restored it in 0.640 seconds. The previous API at `9bc7c50` edited a restored note, and 0.18.0 read the edit. Keep the additive pins table during rollback to 0.17.0. Older versions ignore pins.

For an application-only rollback, confirm migration compatibility first. Migration 008 in 0.17.0 adds the recovery digest, conversation tables and a trigger. Leave these in place for an application rollback to 0.16.0. That version can still read and update notes. It cannot access the new chat and recovery features. The 0.17 rehearsal restored a 49,974-byte synthetic database, used 0.16.0 at `7d9d6e2` to edit a note and verified that edit on 0.17.0. If a compatible prior image is available, set `CORTEX_TAG` to its exact tag and run `docker compose --env-file .env.release -f compose.release.yaml up -d --no-build --no-deps app`. Check the version, sign-in and a saved item. Older versions without health routes expose the API version at `/openapi.json` under `info.version`. If the schema is incompatible, stop writes and plan recovery or a forward migration before changing versions.

## Reproduce the HTTP measurements

Run `uv run --locked python benchmark_load.py` with the native development database, MiniLM and no other benchmark running. The [recorded output](load-baseline.json) identifies the commit, runtime and CPU. The benchmark starts Uvicorn on an ephemeral loopback port and uses a disposable schema with five demo items and 195 synthetic reviews. It finishes indexing before measurement. Each client warms up once per case and reuses its HTTP connection. The application opens a database connection per request. Each case runs once with 60 requests total. Reads fetch **Graph traversal**. Both searches query `maze` and verify that item ranks first. A status or content failure stops the run.

| Route | Clients | Median ms | p95 ms | Requests/s |
| --- | ---: | ---: | ---: | ---: |
| Note read | 1 | 87.17 | 197.08 | 9.90 |
| Keyword | 1 | 93.82 | 197.27 | 9.35 |
| Hybrid | 1 | 175.77 | 264.85 | 5.52 |
| Note read | 4 | 215.32 | 266.41 | 17.44 |
| Keyword | 4 | 262.20 | 497.65 | 13.52 |
| Hybrid | 4 | 293.70 | 400.58 | 13.15 |

All 360 measured requests passed on Windows, Python 3.13.18 and PostgreSQL 17.12 with array scoring. Four clients improved throughput and raised median latency for each operation. One short run cannot explain the difference in tail latency between search modes. Repeat in randomized order and measure database connection setup separately before choosing a pool. Background workers, generation, file uploads, network distance, pgvector and browser rendering were outside this test.

## Student review after the build

A live process can still fail a database read. Restarting it repeatedly during a database outage may add work without resolving the outage. Readiness lets a caller stop sending normal traffic while liveness continues to report a functioning process.

**Assignment.** Predict the status of both probes when one worker dies. Add a test that replaces only the failed worker with a healthy one and verifies recovery without restarting the API. Then explain a failure that both probes would miss.

**Interview questions**

- When is it safe to roll back the application without restoring the database?
- Why exclude session rows, and what other secrets are present in the archive?
- How can throughput increase while p95 latency gets worse? What would you measure next?
