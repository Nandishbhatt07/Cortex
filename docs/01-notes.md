# Assignment 1 · Create and retrieve a note

Suppose you save two notes called “Operating systems”. You edit the second title tomorrow. How will a bookmark still open the right note?

## Three concepts to use

**Identity** answers “which note?” A title describes a note and may change or repeat. A stable ID lets callers keep referring to the same note. An integer counter is easy to inspect. A UUID can be generated independently in multiple processes. Neither grants permission to read a note.

**An invariant** is a rule that must hold for every valid state. For example, every saved note must have a nonblank title. A failed operation must preserve the previous state. Think about which checks must happen before you change anything.

**A contract** describes what callers can observe. A caller needs to know what creation returns, what happens for an unknown ID and whether it can accidentally change saved data by modifying a returned object. Decide these behaviors before choosing how to store notes.

## Design before coding

Write a short design here or bring it to the review in chat.

1. Sketch the note fields and the two operation signatures, including return types and failure behavior.
2. Compare a list and a dictionary for lookup by ID. Explain the expected time cost, memory trade-off and your choice.
3. Decide how to generate IDs and how to prevent callers from changing saved data through a returned reference.

Start in one Python process with in-memory storage. This keeps the rules easy to test. Data disappears at restart and separate server processes would have separate copies. Those limitations motivate the database milestone. Use synthetic notes only.

## Your implementation

From the repository root, create `notes.py` and `test_notes.py`. Use only Python's standard library, including `unittest`. Pick the representation and public interface yourself. Leave HTTP, files, databases and extra operations for subsequent assignments.

Write one failing test for the first row, implement just enough to pass it, then repeat. A test should check the public behavior without inspecting the underlying storage. Give each test fresh state.

| Scenario | Observable outcome |
| --- | --- |
| Save a note with title `  Graphs  ` and an empty body | Reading by the returned ID yields title `Graphs` and an empty body. |
| Save two notes with the same title and different bodies | The IDs differ. Each ID retrieves the correct body. |
| Submit an empty title or only spaces, tabs and newlines | Creation fails as documented. A previously saved note remains unchanged. |
| Save a multiline body with leading spaces and Unicode | Reading it preserves the body exactly. |
| Read an unknown ID | The documented missing-note result occurs. No note is created. |
| Attempt to change a returned note outside the store | The change is blocked or a fresh read still returns the original content. |

After creating the test file, run the following from the repository root in PowerShell. The local Python 3.16 alpha is enough for this exercise. On another machine, use the command for your installed Python 3 interpreter. We will select a stable version before adding FastAPI.

```powershell
python3.16 -m unittest -v test_notes
```

## Review checkpoint

Bring your design, files and test output. If a test fails, include the smallest input that reproduces it, the expected and actual behavior, and your first hypothesis. Leave the failure visible so we can investigate together.

Be ready to answer **“If creation succeeds but a later read returns missing, how would you distinguish a bad ID from a new store instance?”**

After review, a possible commit subject is `feat(notes): create and retrieve notes by stable ID`.
