# Journal and private pins

## What changed

The app uses the CORTEX wordmark with a high-contrast sidebar, copper controls, serif reading surfaces and an original local landscape. A quick note can move between its inline and expanded views without sending a save request. The item editor hides supporting controls during focus mode and keeps the same save and conflict handling. For shortcuts see the [Windows guide](windows-release.md#a-quieter-place-to-write).

## Why pins have their own table

A pin belongs to a reader and an item. Storing that flag on the note would let one reader change the list for everyone, and writing the note would trigger history and answer invalidation. Migration 009 creates a separate table keyed by account and item. The server derives the account from the session and checks workspace access before locking the note. The insert and delete are safe to retry. Deleting an account or note cascades to its pins. Loss of workspace access prevents further reads and changes. A future re-invitation can restore visibility of retained pins.

## Loading and browsing

The login page loads the workspace code after a session is established. It fetches that code alongside the workspace list. Filtering and sorting are memoized. The date strip reuses its activity set and the weekly summary reuses open tasks. The library renders one 40-item page at a time, while the graph and tag counts retain access to the full collection. The notes API still sends the full workspace including note bodies. Measure transfer size and server latency before moving daily summaries and the graph to separate endpoints.

For the Windows production export, the initial HTML referenced six scripts totaling 553,821 bytes before the change and five totaling 473,696 after it. With gzip applied to each file, the estimates were 163,667 and 141,549 bytes. This measures the initial JavaScript only, excluding legacy polyfills, stylesheets, images and the later workspace download. The server may deliver uncompressed responses. To reproduce the measurement after building, run the following from the project root.

```powershell
@'
from pathlib import Path
import re,gzip
root=Path('frontend/out')
files={root/link[1:] for link in re.findall(r'(?:src|href)="(/_next/[^"]+\.js)"', (root/'index.html').read_text(encoding="utf-8")) if 'polyfills' not in link}
print('initial scripts',len(files),sum(p.stat().st_size for p in files),'bytes, gzip estimate',sum(len(gzip.compress(p.read_bytes())) for p in files))
'@ | .\.venv\Scripts\python.exe -E -s -
```

## Repeating the checks

From the project root, run the normal frontend test and build commands and start the local release. For an optional isolated browser test on Windows, use these PowerShell commands. The test creates a temporary sample session, checks focus writing, pins across a reload, the library, connections and chat, and creates then deletes a sample entry. Screenshots use sample data only.

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = "$PWD\.local\ui-test\browsers"
$env:NODE_PATH = "$PWD\.local\ui-test\node_modules"
npm.cmd install --prefix .local\ui-test --no-save --no-audit --no-fund --ignore-scripts playwright@1.56.1
node.exe .local\ui-test\node_modules\playwright\cli.js install chromium --only-shell
node.exe frontend\tests\journal-browser.cjs
```

The browser runs against http://127.0.0.1:8030. The standalone test is separate from the lightweight component tests. The browser dependency lives in the ignored test directory and stays out of the application package.

**Interview prompt** — How would you move browsing to database pagination while keeping date activity, pin state and search counts correct during concurrent edits?