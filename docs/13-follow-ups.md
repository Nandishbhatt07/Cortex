# Follow-up questions and local accounts

## Use the library

The library opens as a list. Select a title to read or edit it, use a tag to narrow the list, or open the connections icon to navigate linked items. The grid remains available beside the sort menu.

Choose **Keep this library** in a sample session before it expires to set your own local username and password. The existing account keeps its workspaces, including the sample content. The server replaces its temporary session. Signing out before conversion ends access to the sample. To start fresh, use **Create a local account** on the sign-in page. Local accounts keep their data in PostgreSQL across sign-outs. For accounts on version 0.17 or newer, [set up recovery](windows-release.md#conversations-and-recovery) before losing your password.

## Check answers against a changing source

1. Save a note titled **Atlas workshop** containing “The Atlas workshop takes place on Tuesday at 3 PM in room 307.”
2. Once the worker has indexed it, choose **Ask Cortex**. Ask *When is the Atlas workshop?* Check the Tuesday citation.
3. Ask *What room is it in?* Verify that the resolved question names the workshop and the answer includes 307. Open the source.
4. Edit the note in another tab, replacing 307 with 508. After indexing, repeat the short question in the original dialog. Open the new citation and compare the revision times.
5. Choose **New topic** to clear the answer. Closing the dialog and switching workspaces also discard the context.

For a repeatable check, start the [local release](10-local-release.md) on port 8030. Run `uv run --locked python check_live.py` from the repo root with the development dependencies. It creates a separate temporary account and a new workspace, chooses two random room numbers, waits for the background index, verifies the citations over HTTP, deletes its own test note and checks that the old reference returns 404. It signs out. The temporary account follows the normal demo cleanup policy.

## How context works

The dialog selects a single cited item automatically. After answers involving several items, choose one in **Follow-up source**. The selection expires after five minutes. The displayed answer remains readable. The browser sends only the question and an optional item ID. The server stores no transcript.

The API recognizes a limited set of English references, such as “it”, “its” and “Where?”. It checks the selected item in the current workspace, resolves the reference with its current title and searches the item's indexed passages. Standalone questions and paired questions search the whole workspace. An ambiguous pronoun can resolve incorrectly, especially if an item covers several topics. Use **New topic** and name the subject explicitly in that case.

If the local model declines a multi-paragraph passage, a follow-up can retry one paragraph. It must uniquely match the most distinct question terms, with at least two matches after removing title words and common question words. The usual answerability, exact-text and revision checks still apply. The model can miss evidence or select a misleading span. Check the source when accuracy matters.

## Engineering exercise

Predict what should happen if two paragraphs match the same number of question terms. Add a test for that tie and a second case where only the title matches. Explain the trade-off between declining the question and asking the model again.

**Interview question** — Why does the API check membership both before retrieval and after model inference? Describe what happens if the note changes while the answer is being generated.
