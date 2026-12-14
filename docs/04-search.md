# Milestone 4 · PostgreSQL search

## Try it

In the [Cortex demo](http://127.0.0.1:8030/), choose the sample library and open Research lab. Press Ctrl+K or click the search box.

| Input | What to check |
| --- | --- |
| `"graph traversal"` | Graph traversal appears as a phrase match. |
| `graphs OR databases` | The five-item sample returns four results before filtering. |
| Same query, Bookmarks and #graphs | Only NetworkX library remains. |
| `graphs -networkx` with those filters | No results. Clear search to restore the library. |
| `networkx.org` | The source address can match even without its domain in the title. |

The browser waits 240 ms after a change before searching. Changing the term, tag, type or sort resets the page. A response from an earlier request cannot replace the latest results. The UI requests 12 items at a time and uses the extra row checked by the API to decide whether to show **Next**. The Connections view filters the starting items. Neighbors can come from anywhere in the same workspace.

## API and ranking

Send a signed-in POST request to `/api/workspaces/{workspace_id}/search`. A JSON body keeps search text out of ordinary request URLs. The same [workspace access check](07-collaboration.md) as note reads runs before the search. A missing session gets 401 and an unknown or inaccessible workspace gets 404.

```json
{
  "q": "graphs OR databases",
  "kind": "bookmark",
  "tag": "graphs",
  "sort": "relevance",
  "limit": 12,
  "offset": 0
}
```

Only `q` is required. The default mode is `keyword`. See [semantic and hybrid ranking](08-hybrid-search.md) for the two additional modes. It accepts 1–256 characters and cannot be blank. The optional kind is `all`, `note`, `document` or `bookmark`. A tag is an exact normalized match. Sort by `relevance`, `date` or `alpha`. Limit is 1–30 and offset is 0–1,000,000. Invalid options return 422. Empty, stop-word-only or exclusion-only parsed queries yield no hits.

The response contains `hits` and `has_more`. Each hit includes the editable item, a plain-text excerpt and a score. React renders the excerpt as text. PostgreSQL uses English stemming, a GIN index on a weighted text vector, and cover-density ranking. The weights for title, tag, body and URL tokens are 1, 0.55, 0.15 and 0.05. Frequency and proximity can also influence the order. The score expresses relative ranking within a query. Ties use most recent edit and then descending ID. Offsets can shift if someone edits between requests.

## Reproduce the baseline

Start the development database as described in the [README](../README.md). The script creates a disposable schema using the same database connection and cleans it up on exit. Run from the repo root.

```powershell
uv run --locked python benchmark_search.py
```

The [generator and judgments](../benchmark_search.py) and [recorded output](search-baseline.json) capture revision, versions, counts and individual cases. The corpus contains 10 target items and 5,000 generated seminar logs with competing terms. Each of 12 positive queries has one intended title. A thirteenth query checks for an empty result. The previous baseline reproduces the v0.3 case-insensitive substring filter in descending edit order.

| Measurement | Local result |
| --- | --- |
| Previous filter, intended item in top five | 3/12 |
| PostgreSQL, intended item in top five | 11/12 |
| Empty-result control | Passed |
| Median / p95 API time | 112.30 ms / 227.86 ms |
| Failed requests | 0 of 104 measured requests |

One warm-up pass of 13 requests preceded eight measured passes, one request at a time. FastAPI TestClient includes authentication, database connection setup, ranking and response serialization. It excludes network transfer, browser rendering and the typing delay. PostgreSQL chose the GIN index for the selective `networkx.org` query after statistics were refreshed. Other queries may use different plans.

The first run retrieved 10/12. Two body mentions of `caching` tied the tag in Queue lab. Increasing the tag weight relative to the body resolved that case. These same queries informed tuning, so this is a development benchmark. Use separate held-out queries for future comparisons. The remaining miss, `OS scheduler`, illustrates a vocabulary mismatch. English stemming does not expand OS into operating systems.

The library still loads all workspace items for browsing, tag counts and connections. Search pagination bounds the search response only. Profile broad queries and large workspaces before deciding whether to pool connections, materialize vectors or paginate the rest of the library.

## Review after building

- Why can a GIN index identify candidate rows while PostgreSQL still needs to score matches?
- Why must workspace access be checked even if an item never appears in navigation?
- Which part of the benchmark would change if we measured from the last keystroke to a rendered card?
- Why should the next relevance experiment use a new query set?
