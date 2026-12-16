# How Cortex works

[Run the app](setup.md) · [Follow the recorded example](demo/README.md) · [Engineering decisions](roadmap.md) · [Source tree](../)

Start with one question from the demo. **“Should I study at 7 AM or 8 PM?”** The practice log knows how many problems you solved. The schedule knows when you are free. Neither note contains a recommendation. Cortex must find both notes, check that you may read them, make a recommendation and let you check its work.

Three ideas explain most of the project.

1. **The library holds the facts you entered.** Notes, document versions, links, conversations and permissions live in PostgreSQL. The user can edit them without asking a model.
2. **Indexes help find those facts.** A word index, vectors for passages and a list of open tasks make different reads practical. They can be derived again from the source material.
3. **A model can interpret a selection of facts.** It can miss a source or reach a weak conclusion. Cortex exposes the selected passages and checks for changes. The user decides what to save.

## How the project grew

| Stage | Engineering problem | Choice and trade-off |
| --- | --- | --- |
| Notes | What counts as a valid note? | The [first exercise](01-notes.md) used a Python dictionary. It made identity and validation easy to test, but a restart lost the data. |
| Persistence | How do two users safely keep and change separate libraries? | [PostgreSQL](../database.py) added durable rows, transactions, foreign keys and migrations. It also introduced database setup and recovery work. |
| Browser application | How can the UI and API share a login? | [Next.js exports static assets](../frontend/next.config.mjs). FastAPI serves them alongside the API. This saves a separate Node server and requires a rebuild after UI changes. |
| Search and imports | Can users find exact phrases and keep working during an import? | A PostgreSQL index handles words. Two worker threads use database-backed queues. Redis would add a separate service to deploy and recover. |
| Local AI | Can related wording retrieve the right passage? Can an answer be checked? | Add embeddings, then constrained extraction, then generative reasoning. Each step adds model files, latency and a different failure mode. |
| Returning users | What should survive a restart, a changed source or a large library? | Persist conversations, invalidate stale answers, derive tasks on writes and page the library. These changes trade write work and schema complexity for predictable reads. |

## What runs where

| Component | Technology and job | Starting point |
| --- | --- | --- |
| Browser | React components and TypeScript manage forms, dialogs, navigation and request state. Next.js builds the static export. | [Page](../frontend/app/page.tsx), [workspace UI](../frontend/app/dashboard.tsx), [API client](../frontend/app/library.ts) |
| HTTP server | Uvicorn runs the FastAPI application. Pydantic validates input. FastAPI dependencies resolve the session and workspace grant. | [Application](../api.py), [input models](../models.py), [permissions](../permissions.py) |
| Persistent store | Psycopg runs parameterized SQL. Migrations define tables, indexes, constraints and triggers. | [Database](../database.py), [SQL migrations](../migrations) |
| Background work | The app starts document and embedding workers. They claim work in PostgreSQL and publish a result only if it still applies. | [Imports](../worker.py), [embeddings](../embeddings.py) |
| Model runtimes | ONNX Runtime runs MiniLM and FLAN-T5 on CPU. The optional Windows path launches llama.cpp with a quantized Qwen3 4B Instruct model. | [Model files](../model_files.py), [extraction](../answer_model.py), [reasoning](../reason_model.py) |
| Operations | Portable Windows tools launch the app locally. Docker Compose defines separate database and release options. GitHub Actions defines checks for future pushes. | [Launcher](../start_cortex.py), [release stack](../compose.release.yaml), [workflow](../.github/workflows/tests.yml) |

## 1. From sign-up to a private library

When the page opens, [page.tsx](../frontend/app/page.tsx) asks `GET /api/auth/me` who is signed in. A 401 before login is expected. After registration or login, it loads the accessible workspaces and the main React interface.

**Authentication** answers “Who is making this request?” [auth.py](../auth.py) uses Argon2 for password hashing. A login issues a random token in an HttpOnly, SameSite Strict cookie scoped to `/api`. The database stores its digest and expiry. Sessions last one day. A sample account can be converted into a regular account using **Keep this library** before signing out.

**Authorization** answers “What may that account do here?” A workspace has an owner. An accepted membership grants either viewer or editor rights. [permissions.py](../permissions.py) checks the owner or accepted grant on requests. A viewer can read shared items and use personal features. Editors can change shared content. Only owners manage invitations and roles. Seeing a note ID or knowing its URL grants no access. Revocation affects future requests and cancels pending imports by the removed editor. Material already downloaded can remain on their machine.

**Recovery** requires a code generated while signed in. The server stores a digest. A new code replaces the old one. Using it changes the password, consumes the code and revokes existing sessions. There is no email fallback. [Recovery UI](../frontend/app/recovery.tsx) · [Sharing tests and role matrix](07-collaboration.md)

## 2. What happens when you save a thought

Try saving this in **Today**.

```text
Friday interview prep
7 AM graph practice before breakfast. #graphs
- [ ] Solve a shortest path problem
```

1. The [journal UI](../frontend/app/today.tsx) submits a quick note with a request ID, the text, optional source IDs and a review date. The first line becomes its title. The backend collects up to 12 distinct inline tags.
2. [capture()](../memory.py) claims a receipt for the account, workspace and request ID. A receipt records a digest of the request and the saved note ID. It verifies the selected sources belong to that workspace.
3. The receipt, note, chosen links and optional review are written together. The database commits them as one transaction. An invalid link can abort the whole save.
4. Database changes update search and task data. A worker builds semantic passages later. This explains why a new note can appear in keyword results before semantic results.

**Why keep a receipt?** Imagine the database commits and the browser loses the reply. Retrying the identical request returns the existing note. Reusing the ID with a different body produces a conflict. This property is called *idempotency*. A second click with a brand-new request ID is a separate operation.

**Editing and history.** [The editor](../frontend/app/editor.tsx) can send the original timestamp in `X-Cortex-Revision`. [notes.py](../notes.py) locks the row and compares the timestamp. A stale edit receives HTTP 409. A client that omits the optional header can still overwrite changes. [Revision history](../documents.py) lets a writer inspect and restore an earlier state. A restore becomes the current revision, retaining the history.

**Drafts and focus.** Focus changes the writing layout. Quick drafts in owned workspaces can survive a refresh in the same browser tab through session storage. An unsaved draft is outside the database backup. Other people using that browser profile could read it. See [the Windows guide](windows-release.md#day-to-day-operation).

## 3. Tasks, reviews, pins and weekly insights

| Feature | What changes underneath |
| --- | --- |
| Tasks | The Markdown line is the source of truth. [Migration 010](../migrations/010_browsing.sql) maintains a table of open lines on writes. Checking a task updates the original note and creates a revision. The UI checks the line and revision first. |
| Review dates | A reminder belongs to the reader and the item. Scheduling your own review leaves the shared note unchanged. |
| Pins | A personal pin is a separate association. Pinning a shared document leaves other readers’ pins and the revision history alone. |
| Journal and insights | [The overview query](../browsing.py) uses the supplied local day and time zone. It groups current items by last edit, counts recurring tags, active days and open tasks. A seven-day pattern can include collaborators’ edits. A proposed question runs only when submitted. |

A date in Today means “last edited on this day.” A note written today about last Friday appears under today. Use history for an older revision.

## 4. Documents, bookmarks and the knowledge graph

**Imports.** [documents.py](../documents.py) accepts trusted text-based PDFs, UTF-8 text or Markdown up to 5 MiB. The upload endpoint returns HTTP 202 and a job to follow. It uses a content digest to recognize repeated submissions in the same context. A background worker locks a queued row with `FOR UPDATE SKIP LOCKED`, claims a 60-second lease, and runs [text extraction](../extract_document.py) in a subprocess. PDF extraction uses pypdf. Scanned pages require an external OCR step.

A worker that crashes can leave an expired lease. Another attempt can claim the job. The completion transaction checks the current attempt and the target revision before publishing. An old attempt cannot overwrite a newer one. Repeated interruptions eventually mark the job failed. The original file, extracted text and history support downloads, replacements and restores. See [the import experiment](05-documents.md).

**Browser capture.** The [extension](../extension/manifest.json) uses `activeTab` when invoked. [handoff.mjs](../extension/handoff.mjs) validates the title and HTTP(S) URL and opens a local review screen using a URL fragment. Review the URL for private query parameters. The signed-in app confirms the destination and submits the bookmark. An existing URL in the same workspace returns the existing item. The server does not fetch or archive the page.

**Graph.** A directed link is a pair of item IDs in one workspace. Linking Friday’s plan to Practice makes the plan a backlink when you open Practice. [links.py](../links.py) also proposes unlinked items by comparing a note’s average vector direction with other items’ closest passages. The UI can show shared tags instead. Suggestions stay separate from stored links until accepted. While writing, the app can look up the end of the current paragraph to suggest earlier thoughts. [Graph UI](../frontend/app/graph.tsx) · [Capture walkthrough](06-links-and-capture.md)

## 5. How search finds a memory

Try “How do I get through a labyrinth?” against a document that only says “maze.” Look at [search.py](../search.py) as you switch modes.

**Keyword.** PostgreSQL turns text into searchable terms and uses a GIN index, which maps terms to matching rows. [The index expression](../migrations/002_search.sql) weights title, tags, body and URL in descending order. `websearch_to_tsquery` handles phrases, exclusions and alternatives. `ts_rank_cd` ranks the matches. Exact identifiers and quoted phrases often suit this path.

**Semantic.** [MiniLM](../embeddings.py) converts text into a list of 384 numbers called an embedding. Long bodies use windows of 192 tokens with 32 tokens of overlap, which helps preserve context near a boundary. Metadata is prefixed to each window. A queue ticket prevents an obsolete indexing attempt from publishing after a newer edit.

The query uses the same encoder. Cortex compares the direction of query and passage vectors and keeps the best passage per item with similarity at least 0.28. Portable PostgreSQL computes a dot product over normalized arrays. If pgvector is installed in the public schema, PostgreSQL casts the arrays and uses cosine distance. Both paths score eligible passages exactly. Search speed can fall as this set grows.

**Hybrid.** Keyword scores and vector similarity use different scales. Reciprocal rank fusion combines their positions. Each list contributes `1 / (60 + rank)`, with ranks starting at one. A missing item contributes zero.

| Example | Keyword rank | Semantic rank | Combined score |
| --- | ---: | ---: | ---: |
| Practice log | 2 | 1 | 1/62 + 1/61 ≈ 0.0325 |
| A different note | 1 | Absent | 1/61 ≈ 0.0164 |

The first item wins because both retrieval methods found it near the top. These values are ranking scores. They have no interpretation as the probability that an answer is correct. See the [evaluation and misses](08-hybrid-search.md).

## Which AI mode should I use?

| Mode | Input and behavior | A good use |
| --- | --- | --- |
| **Gather notes** | [Hybrid retrieval](../answers.py) collects passages and recurring phrases from the current workspace. | “Gather my notes about graph traversal.” Read the passages and write your own linked conclusion. |
| **Ask** | Hybrid retrieval finds passages. FLAN-T5 proposes short answers. The server checks that accepted text occurs in the source and can report insufficient evidence. | “How many problems did I solve after dinner?” Ask a short follow-up about a selected source. |
| **Reflect** | [Qwen3](../reflection.py) interprets retrieved excerpts from the current workspace or all workspaces you own. Each request starts fresh. | “Which of Friday’s two slots fits my practice results?” |
| **Conversations → My notes** | [Saved thread](../conversations.py) plus new retrieval from the current workspace on each question. Previous user questions provide context. | Return to the same question after correcting a source. |
| **Conversations → General** | Qwen3 uses selected conversation history without searching the library. It has no live web access. | “Explain breadth-first search with an example.” Verify important claims independently. |

### Following a question through the system

The common name for retrieving relevant material and giving it to a generator is **retrieval-augmented generation**, or RAG. When you choose Reflect, the following steps happen.

1. [ask.tsx](../frontend/app/ask.tsx) sends the question and scope to `POST /api/workspaces/{workspace_id}/reflect`. The server derives the eligible workspace IDs. “All workspaces I own” excludes spaces other people shared with you. It can include their contributions inside your own spaces.
2. [retrieve()](../reflection.py) searches up to three portions of a long question. It interleaves the ranked lists, removes duplicate items and can fill remaining slots with recent writing. Up to **12 distinct items** share a **7,900-character** budget for titles and passages.
3. [reason_model.py](../reason_model.py) runs Qwen3 locally via llama.cpp. The model sees the question and selected excerpts, each with a source number. Cortex does not retrain the model when you write a note.
4. Before returning the result, the API rechecks identity, permissions and the current version of **every** input. This matters because a user may edit an item or lose access during generation. An uncited passage can still influence the response.
5. The API validates the model’s source numbers and requires citations for a generated reflection. It can add a uniquely matching source for a specific detail. Opening a citation uses the item ID, time and content fingerprint to locate the quoted revision.

A source can genuinely say “eight problems” while the recommendation still overgeneralizes from two observations. Checking a quote establishes what the note said. Evaluating the conclusion is a separate judgment.

### What long-term memory actually means

The database keeps private conversation threads for each account and workspace. The next prompt has limited space. [context()](../conversations.py) selects the opening turn, the two most recent turns and up to two older topical matches. The selection can overlap. General chat uses both sides of selected exchanges. My notes passes prior questions and retrieves evidence again, so earlier generated sentences cannot become evidence just by being repeated.

**Watch the correction at 2:00 in the [demo](https://github.com/Nandishbhatt07/Cortex/releases/download/demo-0.19.0/Cortex-GitHub-compact.mp4).** Each evidence-backed turn stores the IDs of all its inputs. A [PostgreSQL trigger](../migrations/008_conversations.sql) clears the saved answer, citations and input IDs when any contributing note changes or disappears. The original question stays. Reopening shows a source-change notice. Asking again starts a new inference against the updated evidence. That is why the result changes from 2 to 5.

A second guard checks the latest turn ID before committing a reply. If two tabs reply to the same old turn, the later save can return 409 and ask the user to reopen the thread.

## 6. Why a large library opens faster

A 10,000-item library previously sent every note body to the browser. [browsing.py](../browsing.py) now returns 40 previews by default, each up to 360 characters. The editor fetches a single complete item when opened. The journal pages open tasks and review sections separately.

A **cursor** is a bookmark in an ordering. For recent items the key is `(updated_at, id)` descending. If two notes have the same timestamp, the ID breaks the tie. The client sends the last key to get older rows. It can continue even if that particular item was deleted. Changing a filter resets the cursor. Permissions are evaluated again on each request.

Changing a title while browsing alphabetically can move a row across the cursor. A browsing session therefore has no single frozen view of the database. An export requiring a consistent snapshot would need a different read strategy. Ranked search has its own limit and offset pagination. The full Connections view still fetches workspace graph metadata.

In the [10,000-note experiment](19-browsing.md), first-page JSON fell from a 13.4 MB full list to about 21 KB for 40 previews. The median request fell from 294.47 ms to 95.81 ms. The two responses contain different amounts of data. This experiment measured browsing, with no model generation, browser rendering or network transfer.

## 7. Running and debugging Cortex

The manual launcher starts the existing portable database if configured and runs the server at `127.0.0.1:8030`. Closing a browser tab leaves the server running. A stopped process, sleeping laptop or shutdown makes it unavailable. Starting Cortex on Windows sign-in is optional and is not configured by the launcher.

| Symptom | Check first | Why |
| --- | --- | --- |
| The UI says offline | [Liveness](http://127.0.0.1:8030/health/live), then [readiness](http://127.0.0.1:8030/health/ready) | The process can answer HTTP while a database query fails or a worker heartbeat has stalled. |
| A save returns 409 | In browser developer tools, compare the request revision or retry ID with the latest item. Preserve your draft. | A concurrent change and a reused request ID have different fixes. |
| A source is missing | Check the selected workspace, title, permissions and indexing status. Try Keyword, Semantic, then Gather notes. | Finding the passage and answering from it are separate stages. |
| A recommendation sounds wrong | Open the sources and compare their wording with the answer. Repeat after changing one fact. | This separates an incorrect retrieval from a poor interpretation of correct evidence. |
| A task went missing | Open the original note, check its Markdown line and inspect history. | The checklist is derived from the saved text. |

[Health handlers](../operations.py) check the API and worker progress. Use a [backup and recovery rehearsal](10-local-release.md) to verify recovery separately. A successful health check says nothing about the accuracy of a model or the integrity of a backup.

## 8. Prove you understand it

Work from a development database. Predict the outcome of each experiment before running it.

```powershell
uv run --locked python -m unittest -v test_memory.MemoryTests.test_capture_retries_are_atomic_and_never_resurrect_deleted_notes
uv run --locked python -m unittest -v test_conversations.ConversationTests.test_personal_sources_and_stale_answers
uv run --locked python -m unittest -v test_reflection.ReflectionTests.test_uncited_edit_during_inference_suppresses_output
```

| Interview question | What a strong explanation includes |
| --- | --- |
| Why can you retry a save safely? | A stable request ID, payload digest, unique receipt and one transaction. Explain what happens when the reply is lost. |
| Why use PostgreSQL for the queue? | The job and its content can commit together. Explain leases, retries and the cost of polling. Consider an external queue when measured contention or independent scaling justifies it. |
| Why recheck permissions after inference? | Model calls take time. A grant or revision can change while the database transaction is released. |
| Did hybrid search beat semantic search? | On the [recorded set](08-hybrid-search.md) each found 18 of 20 targets in the first five results. Hybrid took longer. The small sample gives no evidence of a universal winner. |
| What is left before wider deployment? | Verify the container and CI remotely, design network access and HTTPS, protect secrets and backups, isolate file processing, and measure concurrent load and model capacity. |

**Your next exercise.** Add a test of your own to [test_conversations.py](../test_conversations.py). In one workspace, save a grounded chat answer about note A. Edit unrelated note B. Reopen the chat and verify the answer survives. Then edit A and verify it disappears. Check which items were supplied to the model before predicting whether B really was unrelated. Explain why checking only the visible citations could give the wrong prediction.

## Further reading

- [Private workspaces](02-workspaces.md), [browser UI](03-frontend.md), [keyword search](04-search.md) and [documents](05-documents.md)
- [Source quotations](09-grounded-answers.md), [paired questions](11-compare-sources.md), [related passages](12-suggested-connections.md) and [follow-ups](13-follow-ups.md)
- [Daily memory](14-daily-memory.md), [Reflect](15-reflect.md), [journal checks](18-journal.md) and [browsing](19-browsing.md)
- [Design decisions and progress](roadmap.md), [deployment rehearsal](10-local-release.md) and [Windows operation](windows-release.md)
