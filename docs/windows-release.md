# Cortex for Windows x64

This private, offline build contains the application, compiled frontend, CPython, PostgreSQL, database tools and three local models. It starts a fresh library. Keep the extracted folder in a private, writable location on a local NTFS drive. Reserve at least 8 GB for the archive, extraction and initial database. Allow additional space for notes and backups.

1. Compare `Get-FileHash .\Cortex-0.19.0-windows-x64.zip` with the SHA-256 digest obtained from the trusted builder. A checksum alone does not authenticate the publisher.
2. Extract all files into a new short path, for example `D:\CortexApp`. Never extract over an existing library. The application is unsigned.
3. Run **Start Cortex.cmd**. Wait for startup and open [Cortex](http://127.0.0.1:8030/). Check [readiness](http://127.0.0.1:8030/health/ready). Use a personal account for long-term work. The sample library expires.
4. Stop the web server with Ctrl+C. PostgreSQL stays available. To shut it down from the extracted directory, run `.\.local\runtime\python\python.exe -E -s local_db.py stop`.

Use the defaults unless testing alongside another installation. For a second installation, set both `$env:CORTEX_PORT='8031'` and `$env:CORTEX_PG_PORT='55433'` in PowerShell before **first** launch and every restart. Use a separate browser profile to isolate cookies. Port changes do not rewrite an existing database URL.

For a backup run `.\.local\runtime\python\python.exe -E -s backup.py save .local\library.dump` with PostgreSQL running. Choose a new filename each time. Keep the digest separately and protect archives like the library. An update requires a tested backup and restore into a clean database. Preserve the original installation until you verify recovery.

Python and application data stay with this installation. Windows libraries, system services, device drivers and browser storage still use host resources. Reflect uses the bundled Vulkan runtime and may be slow or unavailable on unsupported devices. This is a loopback release for a single trusted Windows user. Do not expose it directly to a network.

## Day-to-day operation

Startup is manual. Closing the browser leaves the server running while its terminal is open. After a reboot, open **Start Cortex.cmd** again. The journal checks readiness when it opens, when the window regains focus and every 30 seconds while visible. If the server is offline, start it again and use **Retry**. A server that answers but has a stalled worker reports **Server not ready**.

Use the week strip on **Today** to open current items by their last edit date. A dot marks a day with activity. Use the date selector to jump farther back. These are current versions, so an item moves to the new day after an edit. See the item's version history for previous text.

In workspaces you own, a quick note, selected source IDs, review date and retry ID are kept in this browser tab's session storage until saved, erased or explicitly signed out in that tab. Drafts are readable by that browser profile. They may disappear on tab closure. They are not backed up or synced. A failed save still requires a manual retry. Separate connected-note dialogs and shared workspaces owned by others do not store drafts.

## Conversations and recovery

Sign in to a personal account and choose **Account recovery**. Confirm your password and store the single-use code in a password manager. A new code replaces the old one. **Forgot password?** on the sign-in screen requires the username, saved code and a new password. Signing in again and generating a replacement code completes recovery. A reset invalidates all existing sessions. There is no email fallback. If you lose both your password and the code, Cortex cannot recover the account through this flow.

Choose **Conversations** and start with **My notes** to ask about the current workspace. Expand a source title to check the supporting quote. For a one-off comparison across all workspaces you own, use **Ask Cortex → Reflect**. Choose **General** in a new chat for broad questions without library search. The local model can make mistakes and cannot browse the web. Use the history menu to resume a chat, or the trash button to delete it. The modes stay separate. Chats persist in the local database and its backups. A sample account is temporary.

**Today** highlights repeated tags, active days and open tasks from items last edited within the past seven local calendar days. In shared workspaces this includes other members’ edits. Review the proposed question before sending it. Counts come from the library. The model only runs on submission.

## A quieter place to write

Use **Focus** on Today to expand a quick note. The editor also offers **Focus** for longer writing. Press Escape to return to the normal layout. A quick note keeps its text, cursor, selected links and review date when switching modes. The counter treats runs of non-space characters as words. Ctrl+Enter saves a quick note. Ctrl+S saves an item. Save before leaving the page.

Select the pin beside a title to keep a note, document or bookmark close. Pins are private to your account even when someone else owns the workspace. Today shows up to five pinned items, with due reviews in their own section. Open **Pinned** for the full list. Removing a pin leaves the original item untouched.

Use Ctrl+K to select the search field. Escape in the field clears the query. Browsing displays up to 40 items per page. Filters and ordering apply to the full collection before pagination. Search keeps its own server-side pagination. With five or more conversations, a title filter appears above the history menu.

## Larger libraries

The library requests 40 previews at a time. Use Next and Previous to move through the selected order, tag, type or pins. Opening an item loads the full text. If a shared note moves during browsing, choose the view again to see its latest position. Today shows ten tasks or reviews per page. Use the title or exact #ID filter to find an older link target. The full Connections view loads the graph's metadata on demand.

Before upgrading a populated database, save and verify a backup. Startup builds indexes and extracts pending tasks from existing notes once. Allow time for this migration with writes paused. Keep using the original data folder to retain your library.
