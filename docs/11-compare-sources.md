# Ask Cortex across sources

Cortex 0.11 compares short, quoted answers in the active workspace. Each source button opens the revision that supplied the passage. Identical answers share a heading. When the wording differs, read both passages before drawing a conclusion. Two different strings can describe the same fact. Two identical strings can appear in different contexts.

## Try it

Open **Ask Cortex** in the [sample library](../README.md#try-the-demo). Choose the example under **Try two questions together** or paste the following.

> How do I start building a knowledge map? How many questions should I collect for the retrieval experiment?

The first answer should be “one question” from **Building a knowledge map**. The second should be “ten” from **Retrieval experiments**. Open the second source and return. Both answers should still be there.

Try *Who invented graph traversal? Which search methods should I compare in a maze?* The sample library lacks the inventor’s name. The second part should still find the two search methods.

For a single question with competing evidence, use an empty test workspace. Create a note titled **Atlas event** with the sentence *The Atlas workshop takes place on Tuesday at 3 PM in room 307.* Import a text file named **Atlas schedule.txt** with the same sentence but change Tuesday to Friday. Wait for indexing, then ask *When is the Atlas workshop?* Check which item supports each day. The app leaves the decision about the correct date to you.

## Contract and limits

- The existing `POST /api/workspaces/{workspace_id}/ask` accepts a `question` string up to 256 characters in total. A question mark followed by whitespace starts another part. Three or more parts return 422. Use Shift+Enter for a line break.
- The ordered `sections` array contains a `question` and its `findings`. Each finding contains an exact `answer` span and its own `citation`. No verified match yields an empty array for that part. The overall status is `answered` if any section has a finding. Legacy top-level `answer` and `citation` hold the first supported result.
- Each question independently ranks its top three items using [hybrid retrieval](08-hybrid-search.md). A single item can contribute to both questions. Source numbers identify distinct items, and each button retains the individual passage and revision.
- The [answer checks](09-grounded-answers.md) apply separately to each passage. A candidate copied from another source fails verification. Both questions share the 12-second decoding budget. A timeout fails the request. A failed evidence check on one passage lets the others proceed.
- Before responding, Cortex rechecks session and membership, locks all cited notes in ID order and resolves each distinct revision. A deleted item or lost grant blocks the whole result. Opening a source requires fresh access. No migration, new model, or external API is required.
- Questions are independent. Repeat the subject in the second question. The model has no conversation history. Results are excerpts, and no model decides whether two answers contradict each other.

## Verification and student review

Run `uv run --locked python -m unittest -v test_answers` after [local setup](../README.md#run-locally). Run `npm.cmd test` in `frontend` for the component tests. The real-model tests use a note and an uploaded file with different workshop dates. Controlled tests cover missing answers, borrowing a word from a different passage, deletion and permission loss.

**Assignment.** Add a component test for one document answering two questions from different passages. Predict how many source numbers should appear. Check the highlighted passage after opening each button. Keep the document ID, revision timestamp and fingerprint the same in both fixtures.

**Interview questions**

- Why might ranking the two questions as one query miss a useful answer?
- Why check each proposed answer against only its own passage?
- What is the difference between comparing two strings and proving a factual contradiction?
- What happens if the user loses workspace access after the first answer is generated?
