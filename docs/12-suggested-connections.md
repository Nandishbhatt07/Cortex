# Suggested connections

## Try it locally

In a fresh **Research lab** sample library, choose the graph icon on **NetworkX library**. Under **Related items**, switch between **By meaning** and **Shared tags**. The first shows a passage from **Building a knowledge map** after indexing. The tag view also includes **Graph traversal**, an existing backlink.

Open a suggestion to read it. Choose **Link** to save an outgoing edge, follow the new neighbor and check its backlink. Return to the original item and remove the link under **Manage links**. The suggestion becomes eligible again. A viewer can read suggestions while only editors and owners can save them.

## What the ranking measures

`GET /api/workspaces/{workspace_id}/notes/{note_id}/suggestions` checks membership and verifies the selected item belongs to that workspace. It reads the same stored MiniLM passage embeddings used by search. Opening the graph requires no new model inference.

1. Average the selected item's vectors and normalize that average to unit length. An unusable direction gives an empty result.
2. Exclude the selected item and its incoming and outgoing neighbors. Score each remaining passage in this workspace by cosine similarity to the average.
3. Keep the best passage for each item scoring at least 0.36. Prefer the earliest passage on a tie, then sort items by descending score and ascending ID. Return at most three IDs with up to 240 characters from each matching passage.

The threshold is an initial heuristic. A short excerpt can omit the words that made a passage relevant. A long, multi-topic document can lose a small topic in the average. Shared tags provide a second way to explore connections without depending on the index.

If the selected item has no indexed passages, the UI checks five more times at three-second intervals and then offers **Retry suggestions**. Newly indexed neighbors can appear the next time you open the graph. Saving uses the existing link endpoint and its write permission check.

## Verification and practice

Run `uv run --locked python -m unittest -v test_suggestions` against the local test environment. The model test needs the local search model. Run `npm.cmd test` in `frontend` to check preview, saving, removal, request failures and viewer controls.

For your walkthrough, predict what happens if two passages have vectors (1, 0) and (−1, 0). Use the existing `indexed` test helper to verify the response, including the indexing flag. Explain why the service checks the norm before division.

**Interview question** — How many similarity comparisons do you save by averaging the source passages? Give an example where comparing every passage pair could improve recall, then describe how you would measure the latency cost.
