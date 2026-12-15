# A second brain for daily work

## Start with a thought

On **Today**, write a few lines in your own words. Use **Task** to add a Markdown checkbox, **Revisit** to choose a personal review date and Ctrl+Enter to save. The first line becomes the title. Cortex indexes the body and collects up to 12 distinct inline #tags at capture. A quick note becomes an ordinary versioned item. Editing tags later uses the editor's Tags field.

For example, record a decision about a project, why you made it and one test that could change your mind. A few days later, record what actually happened. The notes can have different titles and tags.

After a pause in typing, Cortex sends up to 256 characters from the end of the current paragraph to its local API for matching. The draft stays out of the search index. Choose **Link** beside an earlier thought to connect it when you save. You can deselect it. Closing the page with an unsaved draft prompts a warning where supported. There is no durable offline draft queue.

## Return to unfinished work

- **Open tasks** collects unchecked lines beginning with `- [ ]` or `* [ ]` from notes. Completing a task edits the original Markdown and creates a revision. Editors can complete shared tasks. Viewers can read them. Reopen a task by editing its line in the note.
- The bell on a recent item schedules tomorrow. **For review** includes overdue items. Finish a review to remove the date or use the bell to defer it. Upcoming dates are listed separately. Dates use the browser's calendar and are private to each reader. These reminders appear in Cortex while it is open.
- When nothing is due, **From your library** rotates through older, unscheduled items beyond the five most recent. It needs enough history. It doesn't insert sample memories.
- **Library** remains the full list. **Connections** follows saved links and backlinks. Use **Keep this library** before a sample session expires if you want a durable local login. A new local account starts empty.

## Reflect across notes

Ask a factual question, or use **Gather notes** with a topic such as *How did my approach to debugging change?* Longer reflections and more than two questions automatically use passage gathering. Up to four portions of a long request contribute interleaved results. The interface accepts 1,800 characters. The original API facts mode still accepts two short questions for older clients.

The local answer model proposes short spans. Cortex checks the spans against accessible source revisions. Gathering uses hybrid retrieval, keeps up to five distinct matching passages and shows recurring wording across different items. If only one item matches, Cortex uses that passage for one extra semantic search. It includes up to two more items with cosine similarity of at least 0.48 and a shared phrase. This heuristic can find an earlier incident through a note about its fix. These phrases describe overlap. They do not prove causality or agreement. You may see passages even when the model has no direct answer. Open a citation to inspect its revision. With **Make a linked note**, edit the draft to express your own conclusion, pick a date to revisit it and save. Until you save, the graph stays unchanged.

## What to verify

With the local release running, use `uv run --locked python check_live.py --seed 14`. This uses HTTP and a separate temporary account. The check exercises indexing, changed and deleted sources, replaying a save, gathering across notes, linking an idea, scheduling it, completing a task, rejecting a stale write and clearing the review. It cleans up its own notes. The account follows the standard demo retention policy.

The browser includes the revision it read when editing or deleting a note. A conflict returns 409 and leaves the newer revision intact. Legacy API clients without that header can still overwrite changes. A receipt for a quick save prevents duplicate inserts when the same request is retried. It is scoped to the reader and workspace and survives deletion to prevent accidental recreation.

## Walkthrough

Choose two related habits from your own routine and one unrelated note. Predict what should surface for a paraphrase you have never tried. Record misses and misleading matches. As a small engineering assignment, add a test for two people reviewing the same shared note on different local dates.

**Interview question** — Why is a task part of the note's version history while a review date belongs to one reader? Explain the failure mode if a save commits but its HTTP response is lost.
