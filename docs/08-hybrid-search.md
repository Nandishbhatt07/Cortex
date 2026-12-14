# Semantic and hybrid search

## Try a vocabulary mismatch

Follow the [setup steps](../README.md#run-locally), including the model download. Open the sample **Research lab** in [Cortex](http://127.0.0.1:8030/). Start typing to reveal the search controls.

1. Search for `how to get through a labyrinth` in **Keyword**. The original sample note uses the word *maze*, so the query misses.
2. Choose **Semantic**. Open **Graph traversal** and compare the passage with the query.
3. Choose **Hybrid**. The card says **Meaning match**. Search for `graph traversal` to see **Keyword + meaning**. A **Keyword match** came only from full-text search.
4. Change the item type, tag or sort order. These filters also apply to semantic candidates. For strict phrase matches, alternatives or exclusions, switch back to **Keyword**.
5. Save a note, replace a document or restore an earlier version. Keyword search updates on commit. Semantic results refresh as the worker catches up. When indexing is pending, the page reports the workspace queue count and retries automatically.

## Retrieval contract

The [existing search endpoint](04-search.md#api-and-ranking) accepts an optional `mode` of `keyword`, `semantic` or `hybrid`. Keyword remains the default. A request for the other modes can use the same pagination and filters.

```json
{
  "q": "how to get through a labyrinth",
  "mode": "hybrid",
  "kind": "note",
  "sort": "relevance",
  "limit": 5
}
```

Semantic and hybrid responses include `indexing` and each hit's `matched_by` value. The three values are `keyword`, `semantic` and `both`. The score is specific to each method. It is unsuitable as a confidence percentage. Keyword-only requests keep the prior response format.

- **Keyword** uses PostgreSQL's weighted English full-text ranking. It supports the operators in the [original benchmark](04-search.md).
- **Semantic** encodes the query and ranks an item by the highest cosine similarity among its current passages. The initial minimum is 0.28. One item contributes at most one result. The matching passage supplies the excerpt.
- **Hybrid** merges both ranked lists by item ID. Each list contributes `1 / (60 + one_based_rank)` when the item appears. An item absent from a list earns zero for that list. This avoids adding dissimilar score scales. Operators constrain the keyword branch only. Both branches apply workspace, kind and tag restrictions before ranking. Pagination follows fusion.

Date and alphabetical ordering change presentation after candidate selection. An uninstalled or invalid model yields HTTP 503 for the two model-backed modes. Keyword search stays available.

## Model and data lifecycle

The [model installer](../model_files.py) verifies the pinned tokenizer and [quantized ONNX weights](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/tree/main/onnx) with SHA-256. The files remain under `.local/minilm`, outside Git. After installation, the application performs inference locally without sending note text or searches to a model service.

The [English MiniLM model](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) produces 384-dimensional embeddings. Each input gets up to 60 metadata tokens from the title, tags and URL followed by up to 192 body tokens. Neighboring passages overlap by 32 body tokens. The encoder masks padding and normalizes the pooled vector to unit length. Benchmark non-English queries separately before relying on multilingual recall.

[Migration 006](../migrations/006_semantic.sql) queues existing notes. An insert or edit invalidates prior passages and assigns a new ticket in the same transaction. The CPU worker reads up to eight items, computes embeddings outside the transaction, then locks each note before consuming its ticket and inserting the passages atomically. If an edit or deletion overtakes the worker, the old ticket cannot publish. Deleted items cascade to both tables. Processing failures delay the batch for 30 seconds. Multiple worker processes may repeat computation. Use one web process for this demo.

The workspace grant is checked before query inference. Only current, accessible rows can participate in ranking. Treat passage text and embeddings as private data in backups. A new encoder or chunking policy needs a migration to clear old passages and queue every item again.

### Database options

Both paths persist unit vectors in a PostgreSQL `real[]` column. With [pgvector](https://github.com/pgvector/pgvector) installed in the public schema, PostgreSQL casts the arrays to vectors and evaluates cosine distance with `<=>`. A stock server calculates the dot product of the unit vectors. Both paths score every eligible passage. A large library would justify profiling a native vector column and an approximate index against this exact baseline.

New Compose databases install pgvector during initialization. To enable it on an existing **Compose** volume after starting the new image, use the database owner from the default configuration.

```powershell
docker compose exec -T db psql -U cortex -d cortex -v ON_ERROR_STOP=1 -f /docker-entrypoint-initdb.d/01-vector.sql
```

The portable Windows 17 server uses the array path. The GitHub Actions workflow provisions pgvector and runs the same tests, including a comparison with portable scoring on controlled vectors.

## Held-out evaluation

Run from the project root with the model installed and the development database running.

```powershell
uv run --locked python benchmark_hybrid.py
```

The [generator and judgments](../benchmark_hybrid.py) were fixed in commit `c1ea386` before the run. These queries are separate from the earlier tuning set. The script creates and drops an isolated schema. It indexes 20 target items and 1,000 synthetic weekly logs. Each positive query has one intended item. The two negative controls have none.

| Mode | Top 1 | Hit at 5 | MRR at 5 | Empty controls | Median | p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Keyword | 10/20 | 10/20 | 0.50 | 2/2 | 97.39 ms | 218.69 ms |
| Semantic | 18/20 | 18/20 | 0.90 | 2/2 | 148.72 ms | 269.37 ms |
| Hybrid | 18/20 | 18/20 | 0.90 | 2/2 | 160.13 ms | 267.29 ms |

The [recorded output](hybrid-baseline.json) includes every top-five list, the model revision, hardware, timings and errors. Mean reciprocal rank at five averages the reciprocal of the target's rank, giving zero for a miss. One warm-up pass preceded three measured passes, with mode order rotating at concurrency one. The 198 measured requests had zero failures. FastAPI TestClient includes authentication, opening a database connection, query inference where applicable, retrieval and serialization. Network, browser rendering and typing delay are excluded.

Indexing took 4.3 seconds including model load. The weight file was 23,046,789 bytes. The passages table and its indexes occupied 2,170,880 bytes. External inference charges were USD 0. Local CPU, electricity and storage costs were not priced. The benchmark used PostgreSQL 17.12 on Windows with portable array scoring. These timings do not measure pgvector.

Both model-backed modes missed `transport furniture` and `reduce urban heat`, retrieving generic weekly logs ahead of the intended items. Hybrid tied semantic search on this small set. The results support a benefit for paraphrases. They cannot establish an advantage for fusion or predict latency on a large document collection. Each benchmark item fit in one passage. A separate integration test checks retrieval near the end of a long item. Keep these results frozen and use fresh queries for future tuning checks.

## Review after building

Trace a query that ranks second in both lists against one that ranks first only in the keyword list. Predict the two fusion scores, then run `uv run --locked python -m unittest -v test_retrieval`. Explain why the passage ticket changes on restore, what happens when a member loses access, and what evidence would justify adding an approximate nearest-neighbor index.
