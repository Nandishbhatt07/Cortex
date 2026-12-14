# Assignment 1 · Create and retrieve a note

> Historical exercise for commit `85d50f1` on port 8010. The in-memory implementation and commands below describe that version. See [private workspaces](02-workspaces.md) for the current build.

Suppose you save two notes called “Operating systems”. You edit the second title tomorrow. How will a bookmark still open the right note?

## Three concepts to use

**Identity** answers “which note?” A title describes a note and may change or repeat. A stable ID lets callers keep referring to the same note. An integer counter is easy to inspect. A UUID can be generated independently in multiple processes. Neither grants permission to read a note.

**An invariant** is a rule that must hold for every valid state. For example, every saved note must have a nonblank title. A failed operation must preserve the previous state. Think about which checks must happen before you change anything.

**A contract** describes what callers can observe. A caller needs to know what creation returns, what happens for an unknown ID and whether it can accidentally change saved data by modifying a returned object. Decide these behaviors before choosing how to store notes.

## After the demo

Open [notes.py](../notes.py) alongside [test_notes.py](../test_notes.py). The store uses an integer counter and a dictionary keyed by ID. Each store owns its own state. The frozen dataclass prevents ordinary field assignments, so a caller can safely read the stored note with its current integer and string fields.

Trace the first create/read test through the two methods. What must change in the store between those calls for the lookup to succeed?

Start in one Python process with in-memory storage. This keeps the rules easy to test. Data disappears at restart and separate server processes would have separate copies. Those limitations motivate the database milestone. Use synthetic notes only.

## First checkpoint

Run the original local demo from that revision. The create/read test now passes. It checks the note retrieved using the returned ID so creation cannot pass just by constructing an object without saving it.

## Tested behavior

| Scenario | Observable outcome |
| --- | --- |
| Save a note with title `  Graphs  ` and an empty body | Reading by the returned ID yields title `Graphs` and an empty body. |
| Save two notes with the same title and different bodies | The IDs differ. Each ID retrieves the correct body. |
| Submit an empty title or only spaces, tabs and newlines | Creation fails as documented. A previously saved note remains unchanged. |
| Save a multiline body with leading spaces and Unicode | Reading it preserves the body exactly. |
| Read an unknown ID | The documented missing-note result occurs. No note is created. |
| Attempt to change a returned note outside the store | The change is blocked or a fresh read still returns the original content. |

## API behavior

Use [the interactive docs](http://127.0.0.1:8010/docs) while the server is running. Both writes require a title of at most 200 characters and a body of at most 100,000 characters. A body may be empty. Invalid input returns 422.

| Request | Success | Missing ID |
| --- | --- | --- |
| POST /api/notes | 201 with the note and its Location header | N/A |
| GET /api/notes | 200 with notes ordered by newest creation | N/A |
| GET /api/notes/{id} | 200 with the note | 404 |
| PUT /api/notes/{id} | 200 with the replacement under the same ID | 404 |
| DELETE /api/notes/{id} | 204 with no body | 404 |

Run both the store and API tests from the repository root.

```powershell
uv run --locked python -m unittest -v
```

## Review after building

- Why does a browser refresh keep saved notes while restarting the server clears them?
- If creation succeeds but a later read returns missing, how would you distinguish a bad ID from a new store instance?
- If two workers each receive one request, what could happen to the IDs and stored notes?

When investigating a failure, record your prediction, the smallest input that reproduces it, the actual result and your first hypothesis.
