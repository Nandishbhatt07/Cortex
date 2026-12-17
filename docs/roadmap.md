# Cortex development roadmap

Each milestone ends with a demonstration, a test of what can go wrong and a short explanation of the trade-offs. The sequence can change as evidence accumulates.

| Milestone | What to build | Evidence for completion |
| --- | --- | --- |
| 1 · Local notes | Python note rules, then a single-process FastAPI API for create, read, list, update and delete | Demonstrate the API locally. Test validation, missing IDs and deletion. Explain what a restart loses. Run tests in GitHub Actions. |
| 2 · Durable private workspaces | PostgreSQL in Docker, migrations, authentication, workspace ownership and tags | Restart without losing data. Prove that a second user cannot list, read or change another user's notes. |
| 3 · Next.js browser library | Next.js with React and TypeScript | Run the README demo. Show empty, loading and error states. A failed save must leave the draft recoverable. |
| 4 · Search without AI | PostgreSQL full-text search, filtering and ranking | Compare ranked results against a small set of queries with expected matches. Check workspace isolation and record baseline latency. |
| 5 · Documents and history | Document ingestion, version history and a worker for slow processing. Evaluate Redis for the queue. | Retry an interrupted job without duplicating content. Restore an older version and verify the search index. |
| 6 · Links and capture | Note links, backlinks, a knowledge graph and browser extension | Capture a source URL with minimal permissions. Test duplicate captures, broken links and private graph edges. |
| 7 · Collaboration | Invitations, roles and revocation | Test a permissions matrix across notes, documents, history, search and links. Demonstrate revocation. |
| 8 · Semantic and hybrid search | Embeddings, pgvector and a ranking strategy | Compare lexical, semantic and combined rankings on the same held-out queries. Report relevance, latency and cost. |
| 9 · Grounded answers | Retrieval-augmented generation with citations to accessible source versions | Check citation support, missing evidence, malicious document instructions and revoked access. |
| 10 · Production | Cloud deployment, release automation, observability, backups and rollback | Demonstrate a deployed release, restore from backup, roll back a change and publish reproducible load measurements. |
| 11 · Compare sources | Keep multiple citations and answer two questions independently | Show differing dates in two items, a missing answer, and revocation during the second question. |
| 12 · Suggested connections | Find related items by meaning and let the user choose links | Compare suggestions with shared tags and check duplicate links, workspace boundaries and viewer restrictions. |
| 13 · Follow-up questions | Use short-lived conversational context and refreshed citations | Resolve a reference, change topics and verify that removed access or switching workspaces clears context. |
| 14 · Daily memory | Capture ideas, connect them while writing, track tasks and revisit conclusions | Verify real save retries, conflict handling, private scheduling and links across unfamiliar notes. |
| 15 · Retrieval quality in everyday use | Measure missed memories, misleading passages and usefulness on unseen prompts | Record independently written examples, compare with keyword search and publish recall, citation accuracy and latency. |
| 16 · Daily journal and release recovery | Browse recent dates, recover a quick note in the same tab and show server health. | Rehearse an uncertain save, a clean install and rollback to 0.15.0. |
| 17 · Conversations and account recovery | Resume private chats, review weekly patterns and recover access using a single-use code. | Verify recall and citations with Qwen, source changes, concurrent turns, recovery replay and session revocation. |
| 18 · Journal and private pins | Write in focus mode, keep private pins in shared workspaces and browse longer libraries. | Verify persistence, draft transitions, pin isolation and responsive layouts. |
| 19 · Large libraries | Page by sort key, retrieve full notes on open and project tasks on write. | Verify edits outside the first page, ties, permissions, task changes, rollback and a 10,000-memory browser workflow. |

## Engineering record

Keep commits small enough to explain in a review. For a significant design decision, record the problem, alternatives, choice, consequences and what would justify revisiting it. Add setup and demo commands to the README as they become runnable.

For benchmarks, keep the script, dataset or generator, query set, commit, environment, warm-up, concurrency and run count together. Record failures alongside results. For search, track both how often a relevant result appears in the top five and the time within which 95% of requests finish.

### Decision 001 · Keep the first notes store in memory

For milestone 1, one Python process owns the notes. This lets us test the same note rules directly in Python and later through FastAPI. A JSON file would survive restarts but would also require decisions about interrupted writes and concurrent edits. PostgreSQL would handle durability and shared access, at the cost of database setup and migrations before we have tested the note contract.

The local demo can lose all notes on restart, and two workers would see different data. Use synthetic data and one worker. Move to PostgreSQL in milestone 2 before promising persistence or serving multiple users.

### Decision 002 · Give the local API a small browser demo

Serve a plain HTML, CSS and JavaScript editor from FastAPI so the first build can be tried without a separate frontend toolchain. The API docs alone support testing individual requests but are awkward for editing notes. The editor loads every note and filters text in the browser. This is only for small demo collections. Keep Next.js in milestone 3 and benchmark ranked database search in milestone 4.

### Decision 003 · Use PostgreSQL for the local library

PostgreSQL now replaces the process-local store from decision 001. It keeps accounts, sessions, workspaces and items across app restarts and leaves room for full-text search. Docker Compose and the Windows portable setup both use PostgreSQL 17. The portable setup avoids a system-wide installation on this machine. Each startup applies pending migrations under a transaction lock.

One account owns each workspace. The API checks ownership, then scopes every item operation to that workspace. Collaboration will require roles in place of the single-owner check. Session cookies hold random tokens. PostgreSQL stores token digests and Argon2 password hashes.

### Decision 004 · Connect bookmarks and notes through tags

An item can include a source URL. Storing links without fetching them gives the library a capture workflow before workers or the extension exist. PostgreSQL text arrays fit small tag sets with no metadata. Revisit separate tag records if we need aliases, workspace-wide renaming or permissions. The editor shows at most four related items from the current workspace by shared tag. The header diagram is decorative. Explicit links, graph navigation and ranked retrieval are still future work.

### Decision 005 · Serve the Next.js export alongside the API

The React frontend gets all private data from FastAPI after the page loads. A separate Next.js server would add a process and require a proxy or cross-origin session configuration. A static export keeps one browser origin and works with the existing session cookie. FastAPI calculates the allowed inline script hashes from the export when it starts. Rebuild the frontend and restart FastAPI together. Revisit this choice if new features require server-side rendering.

A failed save leaves the editor state in memory. Writing drafts to local storage would also keep private text after sign-out on shared computers. Review explicit offline storage and draft recovery before introducing persistent drafts.

### Decision 006 · Rank lexical matches in PostgreSQL

The original in-browser substring filter returned items by recency and required a literal match. Use an expression GIN index, English web search syntax and weighted cover-density ranking for searches. The index covers existing rows and updates transactionally without adding a vector field to the note API. PostgreSQL can still spend time computing ranks for broad queries. Compare stored vectors or a separate search service if profiling justifies the extra storage or synchronization work.

A labeled development query exposed a tie between an explicit tag and two incidental mentions. The [baseline](04-search.md) records the tuning and the remaining vocabulary miss. Keep a separate evaluation set for future semantic and hybrid retrieval.

### Decision 007 · Queue imports and keep file versions in PostgreSQL

The local worker claims a job in a short transaction, then parses the document in a subprocess. A lease allows another worker to recover interrupted work. The worker checks its attempt number before publishing the item, file reference and job state in a single transaction. Using Redis now would require another service and a recovery plan for inconsistencies between the queue and database. Revisit Redis if queue traffic or polling causes measurable database contention.

A trigger preserves the outgoing item and a reference to the uploaded bytes on every update. Restoring a version updates the live row and the file reference together, so the existing full-text index tracks the current version. Database storage keeps local backups simple but grows with file size and edit frequency. Revisit object storage and retention rules before scaling uploads.

### Decision 008 · Store directed links in PostgreSQL

Use a single row per directed link. Composite foreign keys enforce workspace membership on both ends. The reverse index supports backlink lookup, and deleting either endpoint removes the edge. IDs survive renames and content restores. Storing references in free text would require resolving duplicate titles and repairing links on rename. The first graph shows the selected item and its immediate neighbors. Measure graph size before adding a specialized graph store or recursive traversal.

### Decision 009 · Review captures in the signed-in app

The extension requests temporary access to the active tab. It passes the page title and URL to Cortex in a fragment. The app clears the fragment, then lets the user choose a workspace and review the details before saving. Direct API submission from the popup would require handling cross-origin authentication. The review flow costs an extra click and is tied to the local app address. Never use it with sensitive URLs. During capture, the API checks the workspace for an existing normalized URL under a row lock to protect against simultaneous retries.

### Decision 010 · Authorize collaboration through workspace membership

Keep one owner on the workspace. An invitation addresses one registered account and has a unique ID and seven-day expiry. Acceptance activates its viewer or editor grant. A new invitation receives a fresh ID, so an old acceptance request cannot activate a later invitation. Public share links would be easier to forward and harder to bind to a specific recipient.

The API checks a current grant for each read, content change or owner action. Storing the role in a long-lived session would make revocation dependent on cache invalidation. A shared lock on the grant orders requests against removal or downgrade. Permission changes cancel the affected editor's unpublished document jobs in the same transaction. The [permissions matrix](07-collaboration.md) documents the implications for downloads, prior versions and already delivered content.

### Decision 011 · Index passages locally and fuse rankings

After measuring the lexical baseline, add a pinned local MiniLM encoder. This keeps private text on the development machine and makes inference reproducible, at the cost of local CPU and model storage. Split longer items into overlapping passages and rank by each item's strongest passage. Invalidate stale passages when the content changes. Publish only if the original queue ticket is still current.

Keep keyword search as the default for operators, exact identifiers and installations without model files. Reciprocal rank fusion combines two result lists without requiring the raw scores to share a scale. The [held-out evaluation](08-hybrid-search.md) found a gain for paraphrases and equal hit rates for the two model-backed modes. PostgreSQL stores normalized arrays so the same database works with stock portable PostgreSQL and pgvector. Revisit native indexing after measuring larger corpora.

### Decision 012 · Answer from one verifiable passage

[Ask Cortex](09-grounded-answers.md) uses the existing hybrid ranking and a pinned local generator. Free-form generation could summarize multiple items but would require validating each claim against its sources. For the first version we accept a short span from one passage, show its context and abstain when verification fails. This makes answers easy to inspect. It also misses some valid paraphrases and can select a misleading quote. Measure wrong answers and unnecessary abstentions on fresh examples before relaxing the checks.

The current note and its revision history already contain the text needed for a citation. Combine the item ID, timestamp and a content digest to reopen that revision without storing a second copy. Release the shared grant lock during decoding and recheck session, grant and revision before serving an answer. This lets revocation take effect during slow inference. Every later citation read requires a new permission check.

### Decision 013 · Rehearse deployment and recovery on loopback

Keep the service local at the owner's request. Package the frontend export, FastAPI and verified models in one application image. Use a private PostgreSQL service and a named volume separate from the development database. The portable Windows installation remains usable without Docker. A single process keeps the current worker design and avoids duplicating both models in memory. Revisit this choice if concurrent measurements show sustained contention.

Use separate liveness and readiness probes so a database outage can take a process out of service without forcing a restart. Keep incoming request content out of timing logs. Restore a trusted database archive into a fresh target and verify it before changing the application connection. Testing an older API against the restored database checks compatibility independently of recovering lost data. See the [release and recovery runbook](10-local-release.md).

### Decision 014 · Compare independently verified passages

The first successful answer could hide a newer schedule or a second interpretation. Keep up to three findings per question in hybrid rank order. For a pair of questions, run retrieval separately so each topic gets its own candidates. All model calls share one time budget. The [comparison view](11-compare-sources.md) groups identical answers and retains every supporting citation. The alternative of asking a model to blend several passages would make it harder to verify each statement and attribute disagreement. The trade-off is that users choose which source to trust. Revisit synthesis after measuring claim support on a separate set of conflicting and complementary documents.

### Decision 015 · Let readers review related passages before linking

Reuse stored search embeddings to compare one averaged source vector with each eligible passage. This takes one comparison per candidate passage and can miss secondary topics. Comparing every passage pair would multiply the work by the number of source passages. Keep shared tags available for exact topic overlap and leave graph changes to an explicit authorized action. Measure the initial 0.36 cutoff on labeled pairs before treating it as a tuned threshold.

### Decision 016 · Refresh one selected source for a short follow-up

Keep a source ID for five minutes in the open question dialog. Resolve simple English references against the current title and limit retrieval to that authorized item. This avoids sending prior answers back into the model and storing a conversation on the server. A stored transcript would support richer references across turns but would require retention and revocation handling. The current approach can miss references to a person or event buried inside a multi-topic document.

### Decision 017 · Keep the existing library when creating a login

Convert the current sample account in place with an explicit opt-in. This preserves item IDs, revisions and links without a copy step. In one transaction, require that the account is still temporary, set its username and password hash, revoke prior sessions and start a new session. A conflicting name leaves the original library unchanged.

### Decision 018 · Keep shared tasks in notes and review dates per reader

Derive unfinished tasks from Markdown so completion edits a revision users can recover. Store review dates in a separate table keyed by account and item so a private reminder does not alter anyone else's queue. A separate task service could support assignment and dependencies, but would add a second source of truth for a simple checklist.

### Decision 019 · Connect writing to earlier ideas before saving

Use an idle interval and a short paragraph query against the existing workspace index. Let the writer accept links explicitly. Write the new note, optional links, review date and retry receipt in a single transaction. Keep the sentence excerpts and source versions available when the answer model cannot extract a short answer. This limits speculative claims but leaves interpretation to the writer.

### Decision 020 · Synthesize across personal workspaces locally

Use a separate [Reflect mode](15-reflect.md) with a quantized Qwen3 model. An explicit owned scope covers personal libraries while keeping shared-with-me items out. A hosted model could handle longer inputs but would receive private passages. A local process adds startup latency and frees GPU memory on exit. Keep short factual answers and keyword search independent of this model. Revalidate the entire input set after generation and disable cross-workspace draft saves to limit accidental sharing.

### Decision 021 · Keep the Windows application and personal library separate

Package the Python runtime, locked production dependencies, model binaries, PostgreSQL tools and exported frontend from an explicit set of paths. Start with a new library and check the extracted application on separate ports before treating the build as usable. This costs disk space and adds release testing, but allows startup without a system Python install or package downloads. The [Windows guide](windows-release.md) covers the installation. The Compose build still needs an independent deployment test.

### Decision 022 · Recover unsaved writing in the current tab

Use session storage for quick notes in owned workspaces. Separate drafts by account and workspace, preserve the retry ID before sending a save, and clear the draft on success. Keep link IDs instead of copying other notes. A persistent offline queue would require conflict handling and a retention policy for private drafts. The tab gives a smaller recovery window, with no automatic submission after a disconnect. A last-edit date is sufficient for browsing current work. Historical reconstruction still uses item versions.

### Decision 023 · Separate general conversation from evidence

Each PostgreSQL thread belongs to one account, workspace and mode. Keep the opening goal, the last two turns and up to two earlier full-text matches in a bounded context. Very long turns are truncated and older topics can be missed. General chat sends selected questions and answers without library retrieval. Personal chat uses only previous questions for context, searches current material again, and invalidates stored answers whenever an input changes. Old questions remain until the user deletes the conversation. Pre-existing backups and already open pages may still contain earlier data. Previous assistant statements could otherwise become evidence for themselves. For simultaneous replies, check the latest turn again under a row lock after inference.

### Decision 024 · Recover a local account without mail infrastructure

Require the current password to issue a random 192-bit backup code and keep only its digest. Reissue replaces it. Apply the login throttle and consume it under a row lock in the same transaction as the new password and session revocation. This is a standing offline credential until rotated or used. A database restore may reinstate older passwords and codes. Rotate them after a rollback. See [OWASP recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html) for reset-token handling.

### Decision 025 · Test recommendations in both directions

A first clean install declined a question across two libraries, even with both notes retrieved. On a second trial the model chose the correct time but cited only the performance record. The live check now waits for indexing, reverses the performance results in a second account and requires both the schedule and the record each time. Compare the observed outcomes before recommending a choice. Link a passage with a unique matching detail only when the model has already supplied a valid citation. The two trials demonstrate behavior on a specific fixture. They cannot establish general reasoning accuracy.

## Current learning assignment

Follow the [engineering guide](engineering-guide.md#8-prove-you-understand-it) and explain why an answer can change after a source edit. Write a regression test that distinguishes an unrelated edit from changing an input. The student walkthrough and independent test are pending.

## Progress log

| Date | State | Evidence |
| --- | --- | --- |
| 2026-12-13 | Planning complete | Local repository initialized. Roadmap and [first assignment](01-notes.md) prepared. |
| 2026-12-13 | Milestone 1 open | Awaiting the first design and Python tests. No product milestone has passed review yet. |
| 2026-12-14 | Milestone 1 in progress | Ran two starter tests on Python 3.16.0a2. Unknown-ID lookup passed. The create/read test reached the intentional `NotImplementedError`. This was the starting point for the [local demo](../README.md#try-the-demo). |
| 2026-12-14 | Local build verified, milestone 1 open | Store and FastAPI tests passed locally with Python 3.13.18. Verified saving, editing, refreshing, blank-title handling and filtering in the browser. The GitHub Actions workflow has no remote run yet. The student walkthrough is deferred until after building. |
| 2026-12-14 | [Milestone 2](02-workspaces.md) local demo verified, review open | All 15 tests passed with portable PostgreSQL 17, including second-account isolation and session revocation. Verified related items, switching workspaces, and a saved edit and session after restarting the web process. Docker Compose and remote CI have not run here. Student walkthrough deferred. |
| 2026-12-14 | [Milestone 3](03-frontend.md) local demo verified, review open | Next.js production export, TypeScript checks, five frontend tests and fifteen API and validation tests passed locally. Verified the sample library, tag connections, mobile layout, empty workspace and correction of a rejected save in the browser. Remote CI and student walkthrough remain pending. |
| 2026-12-14 | [Milestone 4](04-search.md) local demo verified, review open | 20 backend and 7 frontend tests passed. Verified phrase search, combined filters and exclusions in the browser. On 5,010 synthetic items, 11/12 intended matches were in the top five. Local API p95 was 227.86 ms. Student walkthrough and remote CI remain pending. |
| 2026-12-14 | [Milestone 5](05-documents.md) local demo verified, review open | 25 backend and 11 frontend tests passed, including lease recovery, duplicate uploads, access isolation and an active search during processing. Verified PDF import, text replacement, preview and restore in the browser. Only the restored keyword matched after restore. Student walkthrough and remote CI remain pending. |
| 2026-12-15 | [Milestone 6](06-links-and-capture.md) local graph and capture review verified, review open | 28 backend, 15 frontend and 2 simulated popup tests passed. Verified links between notes, a PDF and bookmarks, backlink navigation, desktop and narrow layouts and duplicate capture in the demo. Real toolbar installation, student walkthrough and remote CI remain pending. |
| 2026-12-15 | [Milestone 7](07-collaboration.md) local demo verified, review open | 33 backend, 19 frontend and 2 popup tests passed. Verified an invitation, acceptance, viewer access, promotion, editing and removal in an isolated two-account browser demo. Revocation cleared the open item while the owner retained the edit. Verified the original demo graph after migration. Student walkthrough and remote CI remain pending. |
| 2026-12-15 | [Milestone 8](08-hybrid-search.md) local demo verified, review open | 39 backend, 20 frontend and 2 popup tests passed. Verified a paraphrase, combined match labels and document filtering in the browser. In 198 measured requests across 1,020 synthetic items, keyword found 10/20 targets in the top five. Semantic and hybrid each found 18/20. Used portable PostgreSQL 17.12 array scoring. Native pgvector, remote CI and student walkthrough remain unverified. |
| 2026-12-15 | [Milestone 9](09-grounded-answers.md) local demo verified, review open | 48 backend, 25 frontend and 2 simulated popup tests passed, along with TypeScript and the production build. Verified all three sample answers, an opened citation, missing evidence, keyboard submission and a 375 px browser layout. API tests cover replaced documents, misleading instructions, deletion and revocation during generation. Student explanation, remote CI and cloud deployment remain pending. |
| 2026-12-15 | [Milestone 10](10-local-release.md) local release verified, review open | Version 0.10.0 started on loopback with both models. TypeScript, frontend export, 51 backend, 25 frontend and 2 popup tests passed. Verified PostgreSQL archive recovery and an API rollback to df7f4fa with a subsequent forward read. All 360 measured HTTP requests passed. Docker startup, container rollback, remote CI and the student walkthrough remain pending. Cloud deployment deferred at the owner's request. |
| 2026-12-15 | [Milestone 11](11-compare-sources.md) local demo verified, review open | 56 backend, 29 frontend and 2 popup tests passed. Verified paired answers, opening the second source and a partial answer in the browser. The local model returned Tuesday and Friday from a note and an uploaded schedule. TypeScript, lockfile verification and production export passed. Student walkthrough and remote CI remain pending. |
| 2026-12-15 | [Milestone 12](12-suggested-connections.md) local demo verified, review open | Version 0.12.0 passed 60 backend, 32 frontend and 2 simulated popup tests, the lockfile check, TypeScript and the production build. Verified a suggested link from NetworkX library to Building a knowledge map, checked the updated graph and removed the test link. Reviewed the library at 375, 783 and 1366 px. Portable PostgreSQL handled scoring. Native pgvector, remote CI and the student walkthrough remain unverified. |
| 2026-12-15 | [Milestone 13](13-follow-ups.md) local demo verified, review open | Version 0.13.0 passed 65 backend, 37 frontend and 2 simulated popup tests, TypeScript, the lockfile check and the production build. Live HTTP verification returned room 420, then 653 after an edit and 404 after deletion. Verified the graph follow-up and its exact citation in the browser. Reviewed the file list at 375, 783 and 1366 px. PostgreSQL integration tests verified keeping the library across sign-out and login. Student walkthrough, real extension toolbar and remote CI remain pending. |
| 2026-12-15 | [Milestone 14](14-daily-memory.md) local journal verified, review open | Ran 71 backend tests, then reran 25 answer and memory tests including a new regression. 42 frontend and 2 simulated popup tests, TypeScript, the lockfile check and static export passed. Live HTTP checks verified a checkout incident and its later fix, task persistence, retry handling, private reviews and stale edit rejection. Checked related notes while writing at 375 and 783 px. Student walkthrough, remote CI, installed extension and production deployment remain open. |
| 2026-12-15 | [Personal reflection](15-reflect.md) local check verified, review open | 35 backend and 43 UI tests plus 2 simulated popup checks passed. TypeScript and export passed. The first reversed example had an incomplete citation. After revising the prompt both live examples cited both workspaces, selecting 7 AM in 12.43 s and 8 PM in 9.12 s. These are demonstration timings only. Student explanation and independent retrieval evaluation remain open. |
| 2026-12-15 | Windows 0.15.0 release tested locally | 77 backend tests and 2 packaging checks passed. Verified an empty new database, independent interpreter, document and embedding worker readiness, changed answers, two cross-workspace recommendations and their sources. The rollback rehearsal restored the test database but stopped at its historical version assertion. Rollback to 0.14.0, public hosting and remote CI remain unverified. |
| 2026-12-15 | Journal and deployment checks for 0.16.0 | 79 backend, 48 frontend and two simulated extension tests passed. TypeScript and production export passed. Verified rollback and forward reads with 0.15.0. The clean Windows release passed live checks for document extraction, indexing, download and two cited Qwen recommendations. Visual review, Docker and remote CI remain open. |
| 2026-12-15 | Conversations, recovery and new identity in 0.17.0 | 85 backend, 52 frontend and 2 extension tests passed. The clean Windows package passed live chat and two cited cross-workspace checks. Production export and a restore with rollback to 0.16.0 passed. The installed Qwen model answered an unfamiliar general prompt in 18.08 seconds, recalled the project codename in 11.36 seconds and cited a new note in 14.95 seconds. Changing the note invalidated its answer. These are single observations. Run `check_conversations.py` to repeat the exercise. Preview rendering, cloud deployment and remote CI remain open. |
| 2026-12-16 | [Journal and private pins](18-journal.md) verified locally, student walkthrough pending | 86 backend, 56 frontend and 2 extension tests passed. Chromium covered desktop, tablet and phone layouts, pins across reloads, focus mode and a full note lifecycle. Initial JavaScript dropped from 553,821 to 473,696 bytes. Restore and rollback to `9bc7c50` passed. The 0.18.0 Windows package passed clean-install checks for document processing, retrieval, chat recall, citation invalidation and two cross-workspace recommendations with reversed evidence. |
| 2026-12-16 | [Large libraries](19-browsing.md) verified locally, student walkthrough pending | 92 backend, 58 frontend and 2 extension tests passed. Chromium exercised 10,000 synthetic memories, long edits, task completion and linking to the oldest item. The first library page was 21,375 bytes and Today was 4,314 bytes. Production build, five viewport widths, recovery to 0.18 and the clean 0.19 Windows package passed. Public deployment and multi-user load testing remain open. |
| 2026-12-16 | Portfolio walkthrough and engineering guide prepared locally | The [three-minute browser demo](demo/README.md) starts at sign-up and shows a real source correction. The [engineering guide](engineering-guide.md) traces the implementation. Local verification passed 92 backend tests, 58 frontend tests, 2 extension tests and TypeScript. Student explanation and remote verification remain open. |
| 2026-12-17 | GitHub source and video prepared | Local checks passed for 92 backend tests, 58 frontend tests, 2 extension tests, TypeScript and the Python dependency lock. The sample [walkthrough](demo/README.md) ships separately from the source. Hosted application deployment and the student walkthrough remain open. |
| 2026-12-17 | Public source, Linux tests and Docker recovery verified | [GitHub Actions on 33faf45](https://github.com/Nandishbhatt07/Cortex/actions/runs/50002147609) passed the frontend build and tests, pgvector integration, real-model answers over HTTP and a second smoke test after restarting the app. The first Linux run exposed missing findings on two kinds of questions. We changed the answerability prompt and added a conservative check for counts spelled out in a passage. The local suite passed 94 backend, 58 frontend and 2 extension tests. Public hosting, broader model evaluation and the student explanation remain open. |
