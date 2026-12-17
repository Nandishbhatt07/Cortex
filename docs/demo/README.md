# Cortex in three minutes

[Download the browser walkthrough (MP4, 9 MB)](https://github.com/Nandishbhatt07/Cortex/releases/download/demo-0.19.0/Cortex-GitHub-compact.mp4)

Can a practice log and a calendar entry help someone choose when to study? This walkthrough starts with a new account and an empty library. Cortex uses two notes from different workspaces to suggest a time for interview prep. The user opens the citations, saves a task, and links the plan back to the practice log.

**Watch the correction at 2:00.** The original note says two problems were solved after dinner. After the count changes to five, reopening the conversation shows a source-change notice in place of the old answer. Asking again returns **5** with the revised passage.

| Time | Action |
| --- | --- |
| 0:00 | Create a local account |
| 0:07 | Write and tag a practice log |
| 0:21 | Create a Calendar workspace and record two free hours |
| 0:37 | Ask a question across both workspaces |
| 0:52 | Open the sources behind the 7 AM recommendation |
| 1:10 | Write a plan, add a task, and link the practice log |
| 1:27 | Follow the link in the knowledge graph |
| 1:35 | Complete the task and inspect version history |
| 1:46 | Ask for the evening count in chat |
| 2:00 | Edit the source, reopen the thread, and ask again |
| 2:24 | Import a Markdown document and check the processed result |
| 2:36 | Try semantic and hybrid search |
| 2:54 | Inspect links and related documents |

Playwright drove Chromium against a local Cortex build at commit `404dd41`, using a disposable PostgreSQL database schema and sample data. The application handled registration, writes, retrieval, and local Qwen3 inference. The recording includes a pointer overlay, captions, and music. Playback speed varies, and the video labels shortened model waits. The results illustrate one run. Model wording and latency can vary.

## Repeat the experiment

After [local setup](../setup.md), use a fresh personal account. Install MiniLM, FLAN-T5 and Qwen3 for the full walkthrough.

1. Add a note called **Practice** in Personal. Write “I solved eight graph problems in my morning practice block. After dinner I solved two in the same amount of time.”
2. Create a workspace called **Calendar**. Save “I have a free hour at 7 AM on Friday and a free hour at 8 PM. Both times are open for interview prep.” as **Schedule**.
3. Wait for indexing. In **Ask Cortex → Reflect**, choose **All workspaces I own**. Ask “Compare my morning and evening graph practice results. Which available time on Friday would you recommend for interview prep? Cite the practice log and schedule.”
4. Open both sources and check whether the suggested hour fits both. In Personal, make a plan with a task, link Practice and follow its graph edge. Check off the task, then inspect history.
5. In **Conversations → My notes**, ask “How many graph problems did I solve after dinner?” Edit Practice, changing two to five. Reopen the thread and check that the old answer has been withdrawn. Ask again and verify the new citation.
6. Import a Markdown file explaining how to find the shortest path through a maze. Once indexed, try “How do I get through a labyrinth?” in Semantic and “maze shortest path” in Hybrid.

**Stronger check** — Reverse the two practice results and ask again. A useful answer should follow the evidence. If the recommendation stays the same, compare the retrieved passages before blaming the model.

## Explore the built-in sample library

For everyday use, start with [the daily journal walkthrough](../14-daily-memory.md). The optional seeded library below is useful for reproducing test cases.

1. Choose **Explore a sample library** if signed out. Under **Connections**, select **Graph traversal** and follow **NetworkX library**. New sample workspaces include this link. Use **Manage links** to add your own. Switch back to **Library**.
2. Choose **Add item**. Enter a title, a source URL and the tags `research, graphs`. Save, then check **Bookmarks**. Cortex stores the URL without downloading the page.
3. Choose **New workspace** in the sidebar. Switch back to **Research lab** to find the saved item.
4. Search for `graphs OR databases`. Combine **Bookmarks** and **#graphs**, then clear the search. Try `"graph traversal"` for a phrase match. For a paraphrase, enter `how to get through a labyrinth` and compare **Keyword**, **Semantic** and **Hybrid**. Allow the background worker to finish indexing new items.
5. Choose **Import** to add a trusted text-based PDF, UTF-8 text file or Markdown file up to 5 MiB. Search for a phrase from the document. Open the item and choose **Upload new version**, then use **Version history** to restore the original. [Try the two-file demo](../05-documents.md).
6. Try the [browser extension and bookmark review](../06-links-and-capture.md#save-a-page-from-chrome-or-edge). Repeat a capture to see how Cortex handles duplicate URLs.
7. On a registered local account, use **Sharing & invitations** in the sidebar to invite another local username. See the [two-account walkthrough and permission matrix](../07-collaboration.md).
8. In **Research lab**, choose **Ask Cortex** and try *Which search methods should I compare in a maze?* Open the **Graph traversal** citation and check the highlighted passage. Then ask *Who invented graph traversal?* The sample library has no evidence for that question.
9. In **Ask Cortex**, enter *How do I start building a knowledge map? How many questions should I collect for the retrieval experiment?* Compare the answer about starting a knowledge map with the number of questions to collect for the retrieval experiment. Open the second citation and choose **Back to answer**.
10. In **Library**, choose the graph icon on **NetworkX library**. Compare **By meaning** with **Shared tags**. Once indexed, **Building a knowledge map** should appear under **By meaning** if the two items are unlinked. Choose **Link**, check the new neighbor, then remove it under **Manage links** to restore the sample graph.
11. [Try a follow-up and change the underlying note](../13-follow-ups.md). Restart the web app and reload the page. Verify that your saved item is still there.

Demo sessions are temporary. Signing out ends access to that sample library. Demo accounts older than a day are removed on a subsequent sign-in or session creation. To keep your current workspaces and their contents, choose **Keep this library** in the sidebar before signing out. To start with a new, empty library, choose **Create a local account** on the sign-in page. Use 3–32 letters, numbers or underscores for the username and 12–128 characters for the password. Registered accounts retain their workspaces after sign-out. Sessions expire after 24 hours.
