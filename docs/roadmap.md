# Cortex development roadmap

Each milestone ends with a demonstration, a test of what can go wrong and a short explanation of the trade-offs. The sequence can change as evidence accumulates.

| Milestone | What to build | Evidence for completion |
| --- | --- | --- |
| 1 · Local notes | Python note rules, then a single-process FastAPI API for create, read, list, update and delete | Demonstrate the API locally. Test validation, missing IDs and deletion. Explain what a restart loses. Run tests in GitHub Actions. |
| 2 · Durable private workspaces | PostgreSQL in Docker, migrations, authentication, workspace ownership and tags | Restart without losing data. Prove that a second user cannot list, read or change another user's notes. |
| 3 · First browser demo | Next.js with React and TypeScript | Run the README demo. Show empty, loading and error states. A failed save must leave the draft recoverable. |
| 4 · Search without AI | PostgreSQL full-text search, filtering and ranking | Compare ranked results against a small set of queries with expected matches. Check workspace isolation and record baseline latency. |
| 5 · Documents and history | Document ingestion, version history and a worker for slow processing. Evaluate Redis for the queue. | Retry an interrupted job without duplicating content. Restore an older version and verify the search index. |
| 6 · Links and capture | Note links, backlinks, a knowledge graph and browser extension | Capture a source URL with minimal permissions. Test duplicate captures, broken links and private graph edges. |
| 7 · Collaboration | Invitations, roles and revocation | Test a permissions matrix across notes, documents, history, search and links. Demonstrate revocation. |
| 8 · Semantic and hybrid search | Embeddings, pgvector and a ranking strategy | Compare lexical, semantic and combined rankings on the same held-out queries. Report relevance, latency and cost. |
| 9 · Grounded answers | Retrieval-augmented generation with citations to accessible source versions | Check citation support, missing evidence, malicious document instructions and revoked access. |
| 10 · Production | Cloud deployment, release automation, observability, backups and rollback | Demonstrate a deployed release, restore from backup, roll back a change and publish reproducible load measurements. |

## Engineering record

Keep commits small enough to explain in a review. For a significant design decision, record the problem, alternatives, choice, consequences and what would justify revisiting it. Add setup and demo commands to the README as they become runnable.

For benchmarks, keep the script, dataset or generator, query set, commit, environment, warm-up, concurrency and run count together. Record failures alongside results. For search, track both how often a relevant result appears in the top five and the time within which 95% of requests finish.

## Progress log

| Date | State | Evidence |
| --- | --- | --- |
| 2026-12-13 | Planning complete | Local repository initialized. Roadmap and [first assignment](01-notes.md) prepared. |
| 2026-12-13 | Milestone 1 open | Awaiting the first design and Python tests. No product milestone has passed review yet. |
