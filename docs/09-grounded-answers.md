# Ask Cortex

Ask a short factual question in English about the active workspace. Each finding pairs an answer with a passage and a link to the exact item revision. Version 0.11 adds [source comparisons and paired questions](11-compare-sources.md). Search filters from the library view don’t limit the question. The model reads indexed note bodies, bookmark descriptions and extracted document text. It never fetches a bookmarked site.

## Run the demo

Follow the [local setup](../README.md#run-locally). Install the two CPU models once with `uv run --locked python model_files.py --answers`. This checks SHA-256 digests pinned in [model_files.py](../model_files.py). The additional [quantized ONNX files](https://huggingface.co/Xenova/flan-t5-base/tree/c6a1b98a4a35e1063d88edaceef4dc52cf3b2784/onnx) and tokenizer for [FLAN-T5 Base](https://huggingface.co/google/flan-t5-base) occupy 277,087,640 bytes. They stay under the ignored `.local/` directory. Questions and source text stay on the local server. The original Ask view keeps follow-ups in the tab. The separate [Conversations view](windows-release.md#conversations-and-recovery) stores its history in PostgreSQL.

Choose **Explore a sample library**, let the worker index the items, then open **Ask Cortex** in **Research lab**. On a narrow screen, choose the speech bubble. Use Enter to submit or Shift+Enter for another line. Open the citation to compare the answer with the highlighted passage, then choose **Back to answer**.

| Question in a fresh sample library | Expected result |
| --- | --- |
| How many questions should I collect for the retrieval experiment? | “ten” from **Retrieval experiments** |
| Which search methods should I compare in a maze? | Both breadth-first and depth-first from **Graph traversal** |
| How do I start building a knowledge map? | “one question” from **Building a knowledge map** |
| Who invented graph traversal? | Insufficient evidence, even though a note is about graph traversal |
| What is the capital of France? | Insufficient evidence |

## How an answer is selected

1. `POST /api/workspaces/{workspace_id}/ask` takes a JSON body such as `{"question":"When is the Atlas workshop?"}`. A valid session and a workspace read grant are required. The API rejects blank questions and limits input to 256 characters.
2. Reuse [hybrid retrieval](08-hybrid-search.md) on that workspace. Inspect up to three items per question in fused rank order. Require an indexed body passage with cosine similarity of at least 0.36. This is a starting heuristic. The fusion score measures rank agreement and has no calibrated probability interpretation.
3. Release the membership lock after retrieval. For each eligible passage separately, ask the local model whether it can answer the question. When the title repeats the start of a quick capture, omit the duplicate and trailing hashtags from the prompt. The full quote stays visible in the citation. A positive verdict permits a second pass to propose a short answer. The same model performs both tasks, so their errors can be correlated.
4. Accept each proposal that appears in the passage at word boundaries, ignoring case and trimming surrounding quotation marks or a final period. For a "how many" question, a model may produce digits when the note spells out a count. For 0 through 19, Cortex can match the written count if the next word matches the requested unit and just one sentence names that unit with a single recognized quantity. For example, a proposed 7 for "how many samples" can cite "Seven" in "Seven samples". Copy the original characters into the answer. The server picks the source and verifies the quote occurs in its body. Recheck the session, permission and source revision before returning the result.
5. If no answer passes, return `insufficient` with null answer and citation. The `indexing` count warns about pending work. A newly imported or edited source may only become eligible on a later request.

Each application process handles one question at a time. The runtime checks a 12-second deadline between decoding steps, skips prompts longer than 512 tokens, and allows up to 48 output tokens per pass. This is a cooperative limit. A slow individual inference call can overrun it. A busy process returns 429, missing or unreadable models return 503, and a decoding timeout returns 504. Search by keyword remains available.

## Citations and access

The API supplies the item ID, title, original timestamp with timezone, content fingerprint and verbatim excerpt. Opening a citation sends `GET /api/workspaces/{workspace_id}/notes/{note_id}/evidence` with `at` and `fingerprint` query parameters. Preserve the original timestamp string including fractional seconds when constructing the request. A JavaScript Date round trip can lose PostgreSQL microseconds.

This read checks the current workspace grant again. The query considers the current row and prior versions in one database snapshot. It compares the SHA-256 digest of the title, body, tags, URL and original filename. The digest identifies content within the authorized item and timestamp. Possession of that digest grants no access. If the item changed, the read-only viewer can show archived text. If the item was deleted or access revoked, the request fails. Already delivered text cannot be recalled.

## Failure cases and limits

- The model can select the wrong phrase, miss negation, or abstain despite relevant evidence. In a local probe it found Tuesday in a workshop announcement but missed room 307 in the same sentence. Check the quote before relying on a result. The comparison view preserves differing answers for review. Cortex does not determine which source is correct or synthesize a new claim.
- Common English instruction overrides in a question, title or source body are filtered. That heuristic can reject genuine material and miss disguised instructions. The model has no tools, sees one passage at a time, and cannot set citation IDs or execute actions. React renders text as text. A malicious author can still write false information.
- Exact copying is a provenance check. It cannot prove that an answer follows logically from the source. The demo cases are regression checks, not an accuracy estimate. Before tuning the threshold, label fresh questions including unanswerable ones. Measure wrong answers and unnecessary abstentions separately.

## Reproduce the tests

With PostgreSQL running and both models installed, run the following from the repository root.

```powershell
uv run --locked python -m unittest -v test_answers
Push-Location frontend
npm.cmd test
Pop-Location
```

Four backend tests exercise the real models. The other answer tests control model outputs to reproduce failure paths with PostgreSQL, including document replacement, deletion during decoding, permission loss, an injected document, tampering, a made-up span and model errors. The browser component tests cover a read-only viewer, a revoked citation, cancellation, keyboard submission, pending indexing and retry after failure.

## Student review after the build

**Assignment.** Add one regression test for an edit during decoding. Use a short workshop note. Predict which body the citation should show if another editor changes Tuesday to Friday after retrieval. Simulate that edit from the generation callback and verify both the returned quote and the reopened version. Verify what the next question sees after reindexing. Keep the test independent of model downloads.

**Interview questions**

- Why does a matching substring fail to establish that a claim is true?
- What would happen if the membership lock were held during generation? What race would remain if the second check were removed?
- Why preserve a revision timestamp alongside the item ID? Which operations move data into history?
- How would you decide whether a lower cosine threshold improves the experience for users?
