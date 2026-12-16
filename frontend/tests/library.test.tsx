import "./browser.mjs";
import { journal } from "./fixtures";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ImportDialog, VersionHistory } from "../app/documents";
import { Editor } from "../app/editor";
import { Dashboard } from "../app/dashboard";
import { filterItems, Item, relatedTo, tagsOf } from "../app/library";

const row: Item = {
  id: 10,
  workspace_id: 1,
  title: "Trees",
  body: "Traversal",
  tags: ["graphs", "research"],
  updated_at: "2026-12-14T00:00:00Z",
  source_url: null,
};
const link = { ...row, id: 11, title: "NetworkX", source_url: "https://networkx.org/" };
const extra = { ...row, id: 12, title: "Papers", tags: ["research"] };
const original = global.fetch;
afterEach(() => {
  cleanup();
  global.fetch = original;
});

test("browsing combines type and tag filters without mutating the library", () => {
  const items = [row, link, extra];
  assert.deepEqual(filterItems(items, "Bookmarks", "graphs"), [link]);
  assert.deepEqual(filterItems(items, "Notes", "graphs"), [row]);
  assert.deepEqual(filterItems(items, "Library", "absent"), []);
  assert.deepEqual(tagsOf(items), [
    ["research", 3],
    ["graphs", 2],
  ]);
});

test("connections exclude self, unrelated notes and other workspaces", () => {
  const rows = [
    row,
    extra,
    { ...link, id: 13, workspace_id: 2 },
    { ...row, id: 14, tags: [] },
    link,
  ];
  assert.deepEqual(
    relatedTo(row, rows).map((x) => x.item.id),
    [11, 12],
  );
});

test("a rejected save preserves the draft and retries the same update", async () => {
  const calls: RequestInit[] = [];
  global.fetch = async (path, init) => {
    assert.equal(path, "/api/workspaces/1/notes/10");
    calls.push(init!);
    return calls.length === 1
      ? Response.json({ detail: "Check the title field." }, { status: 422 })
      : Response.json({ ...row, body: "Edited" });
  };
  const committed: (Item | null)[] = [];
  render(
    <Editor
      space={1}
      item={row}
      initialTag=""
      bookmark={false}
      items={[row]}
      commit={(item) => committed.push(item)}
      follow={() => {}}
      close={() => {}}
    />,
  );
  const field = screen.getByLabelText("Notes") as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: "Edited" } });
  fireEvent.click(screen.getByText("Save item"));
  assert.match((await screen.findByRole("alert")).textContent!, /title/);
  assert.equal(field.value, "Edited");
  assert.equal(committed.length, 0);
  fireEvent.click(screen.getByText("Save item"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls[0].method, "PUT");
  assert.equal(calls[0].body, calls[1].body);
  assert.equal(committed[0]?.body, "Edited");
});

const dashboard = (
  <Dashboard
    user={{ id: 1, username: "test", demo: false }}
    initialSpaces={[
      { id: 1, name: "Research", owner: "test", role: "owner" as const },
      { id: 2, name: "Reading", owner: "test", role: "owner" as const },
    ]}
    onExit={() => {}}
  />
);

test("a stale workspace response cannot replace the active empty workspace", async () => {
  let resolveFirst!: (result: Response) => void;
  global.fetch = async (path) =>
    String(path).includes("/1/")
      ? new Promise((resolve) => {
          resolveFirst = resolve;
        })
      : Response.json(journal([]));
  render(dashboard);
  assert.ok(screen.getByRole("status"));
  fireEvent.change(screen.getByLabelText("Workspace"), { target: { value: "2" } });
  await screen.findByText("Nothing here yet");
  resolveFirst(Response.json(journal([row])));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(screen.queryByText(row.title), null);
  assert.ok(screen.getByText("Nothing here yet"));
});

test("load errors offer a retry and the successful retry shows the collection", async () => {
  let first = true;
  global.fetch = async () => {
    if (first) {
      first = false;
      throw new TypeError("offline");
    }
    return Response.json(journal([row]));
  };
  render(dashboard);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByText("Retry"));
  assert.ok(await screen.findByText("Trees"));
});

test("ranked results use the server's order and combine type, tag, sort and page", async () => {
  const calls: Record<string, unknown>[] = [];
  global.fetch = async (path, init) => {
    if (String(path).endsWith("/overview")) return Response.json(journal([row, link]));
    if (String(path).endsWith("/browse"))
      return Response.json({ items: journal([row, link]).items, total: 2, next: null });
    assert.equal(path, "/api/workspaces/1/search");
    assert.equal(init?.method, "POST");
    const data = JSON.parse(String(init?.body));
    calls.push(data);
    const hits = data.offset ? [row] : data.kind === "bookmark" ? [link] : [link, row];
    return Response.json({
      hits: hits.map((h) => ({ ...h, excerpt: "Found " + h.title })),
      has_more: !data.offset,
    });
  };
  render(dashboard);
  await screen.findByText("Trees");
  const field = screen.getByLabelText("Search library");
  fireEvent.change(field, { target: { value: "tree" } });
  await screen.findByText("Found NetworkX");
  assert.equal(screen.getAllByRole("article")[0].querySelector("strong")?.textContent, "NetworkX");
  fireEvent.click(screen.getByText("Next"));
  await screen.findByText("Page 2");
  assert.equal(calls.at(-1)?.offset, 12);
  fireEvent.change(screen.getByLabelText("Item type"), { target: { value: "Bookmarks" } });
  fireEvent.change(screen.getByLabelText("Filter by tag"), { target: { value: "graphs" } });
  fireEvent.change(screen.getByLabelText("Sort items"), { target: { value: "date" } });
  await screen.findByText("Found NetworkX");
  assert.deepEqual(calls.at(-1), {
    q: "tree",
    mode: "keyword",
    kind: "bookmark",
    tag: "graphs",
    sort: "date",
    limit: 12,
    offset: 0,
  });
  fireEvent.click(screen.getByText("Clear search"));
  assert.equal(screen.queryByText("Found NetworkX"), null);
  assert.ok(await screen.findByText("Trees"));
});

test("failed search can retry and old responses cannot replace new results", async () => {
  let finish!: (result: Response) => void;
  let started!: () => void;
  const first = new Promise<void>((resolve) => {
    started = resolve;
  });
  let failed = false;
  global.fetch = async (path, init) => {
    if (String(path).endsWith("/overview")) return Response.json(journal([row, link]));
    const { q } = JSON.parse(String(init?.body));
    if (q === "first")
      return new Promise((resolve) => {
        finish = resolve;
        started();
      });
    if (!failed) {
      failed = true;
      return Response.json({ detail: "Please retry" }, { status: 503 });
    }
    return Response.json({ hits: [], has_more: false });
  };
  render(dashboard);
  await screen.findByText("Trees");
  const field = screen.getByLabelText("Search library");
  fireEvent.change(field, { target: { value: "first" } });
  await first;
  fireEvent.change(field, { target: { value: "second" } });
  await screen.findByText("Please retry");
  fireEvent.click(screen.getByText("Retry search"));
  await screen.findByText("No matching items");
  finish(Response.json({ hits: [link], has_more: false }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(screen.getByText("No matching items"));
});

const documentItem = { ...row, filename: "Tree index.md" };

test("documents appear separately from plain notes and bookmarks", () => {
  const items = [documentItem, extra, link];
  assert.deepEqual(filterItems(items, "Documents", "graphs"), [documentItem]);
  assert.deepEqual(filterItems(items, "Notes", "research"), [extra]);
  assert.deepEqual(filterItems(items, "Bookmarks", ""), [link]);
});

test("import sends original bytes with the encoded filename and opens the ready item", async () => {
  const file = new File(["Traversal"], documentItem.filename);
  const job = { id: 3, state: "ready", note_id: row.id, filename: file.name };
  const requests: RequestInit[] = [];
  const opened: Item[] = [];
  global.fetch = async (path, init) => {
    if (init?.method === "POST") {
      assert.equal(path, "/api/workspaces/1/documents");
      requests.push(init);
      return Response.json(job, { status: 202 });
    }
    if (path === "/api/workspaces/1/notes/10") return Response.json(documentItem);
    return Response.json(requests.length ? [job] : []);
  };
  render(
    <ImportDialog space={1} target={null} close={() => {}} open={(item) => opened.push(item)} />,
  );
  fireEvent.change(screen.getByLabelText("Choose a document"), { target: { files: [file] } });
  fireEvent.click(screen.getByRole("button", { name: "Import document" }));
  fireEvent.click(await screen.findByText("Open document"));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body, file);
  assert.equal(new Headers(requests[0].headers).get("x-filename"), "Tree%20index.md");
  assert.deepEqual(opened, [documentItem]);
});

test("history previews a specific file and restores it to the same library item", async () => {
  const past = { ...row, id: 7, filename: "First.pdf", body: "Earlier draft" };
  const restored: Item[] = [];
  const path = "/api/workspaces/1/notes/10/versions";
  global.fetch = async (url, init) => {
    if (url === path) return Response.json([past]);
    if (url === path + "/7") return Response.json(past);
    assert.equal(url, path + "/7/restore");
    assert.equal(init?.method, "POST");
    return Response.json({ ...past, id: row.id });
  };
  render(
    <VersionHistory item={documentItem} back={() => {}} restored={(item) => restored.push(item)} />,
  );
  fireEvent.click(await screen.findByText(/First.pdf/));
  await screen.findByText("Earlier draft");
  assert.equal(
    screen.getByRole("link").getAttribute("href"),
    "/api/workspaces/1/notes/10/file?version=7",
  );
  assert.deepEqual(restored, []);
  fireEvent.click(screen.getByText("Restore version"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(restored, [{ ...past, id: row.id }]);
});

test("closing an import while processing refreshes an active search when ready", async () => {
  const queued = { id: 3, state: "queued", note_id: null, filename: documentItem.filename };
  let submitted = false;
  let searches = 0;
  global.fetch = async (path, init) => {
    const url = String(path);
    if (url.endsWith("/overview")) return Response.json(journal([]));
    if (url.endsWith("/search")) {
      searches++;
      return Response.json({
        hits: submitted ? [{ ...documentItem, excerpt: "Traversal", score: 1 }] : [],
        has_more: false,
      });
    }
    if (url.endsWith("/documents/3"))
      return Response.json({ ...queued, state: "ready", note_id: row.id });
    if (url.endsWith("/notes/10")) return Response.json(documentItem);
    if (init?.method === "POST") {
      submitted = true;
      return Response.json(queued, { status: 202 });
    }
    return Response.json(submitted ? [queued] : []);
  };
  render(dashboard);
  await screen.findByText("Nothing here yet");
  fireEvent.change(screen.getByLabelText("Search library"), { target: { value: "Traversal" } });
  await screen.findByText("No matching items");
  fireEvent.click(screen.getByLabelText("Import document"));
  fireEvent.change(screen.getByLabelText("Choose a document"), {
    target: { files: [new File(["Traversal"], documentItem.filename)] },
  });
  fireEvent.click(screen.getByText("Import document", { selector: "button" }));
  await screen.findByText(/Processing will continue/);
  fireEvent.click(screen.getByLabelText("Close dialog"));
  await screen.findByRole("button", { name: "Open Trees" });
  assert.equal(searches, 2);
});

test("switching search modes resets pagination and shows evidence for hybrid matches", async () => {
  const requests: Record<string, unknown>[] = [];
  global.fetch = async (path, init) => {
    if (String(path).endsWith("/overview")) return Response.json(journal([row, link]));
    const data = JSON.parse(String(init?.body));
    requests.push(data);
    if (data.mode === "semantic") return Response.json({ hits: [], indexing: 1, has_more: false });
    const hits =
      data.mode === "hybrid"
        ? [
            { ...row, matched_by: "both", excerpt: "Trees and graphs" },
            { ...link, matched_by: "semantic", excerpt: "Network diagrams" },
          ]
        : [row];
    return Response.json({ hits, has_more: !data.offset });
  };
  render(dashboard);
  await screen.findByText("Trees");
  fireEvent.change(screen.getByLabelText("Search library"), { target: { value: "paths" } });
  fireEvent.click(await screen.findByText("Next"));
  await screen.findByText("Page 2");
  fireEvent.click(screen.getByText("Semantic"));
  await screen.findByText(/Indexing 1 item/);
  assert.equal(requests.at(-1)?.offset, 0);
  fireEvent.click(screen.getByText("Hybrid"));
  await screen.findByText("Keyword + meaning");
  assert.ok(screen.getByText("Meaning match"));
  assert.equal(screen.queryByText(/Indexing 1 item/), null);
  assert.equal(requests.at(-1)?.mode, "hybrid");
  assert.equal(requests.at(-1)?.q, "paths");
});
test("keeping a sample library updates the account and preserves the selected workspace", async () => {
  const demo = { id: 8, username: "demo-guest", demo: true };
  const calls: string[] = [];
  global.fetch = async (url, init) => {
    calls.push(String(url));
    if (url === "/api/auth/keep") {
      const data = JSON.parse(String(init?.body));
      assert.equal(data.username, "reader");
      return Response.json({ id: 8, username: data.username, demo: false });
    }
    return Response.json(journal([row]));
  };
  render(
    <Dashboard
      user={demo}
      initialSpaces={[{ id: 1, name: "Review", owner: demo.username, role: "owner" }]}
      onExit={() => {}}
    />,
  );
  await screen.findByText("Trees");
  fireEvent.click(screen.getByText("Keep this library"));
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: "reader" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "only-a-test-value" } });
  fireEvent.click(screen.getByText("Create local account"));
  await screen.findByText("Local account");
  assert.ok(screen.getByText("reader"));
  assert.ok(screen.getByText("Trees"));
  assert.equal(screen.queryByText("Keep this library"), null);
  assert.deepEqual(calls, ["/api/workspaces/1/overview", "/api/auth/keep"]);
});

test("changing workspaces drops the answer and its follow-up context", async () => {
  global.fetch = async (url) =>
    String(url).endsWith("/ask")
      ? Response.json({
          status: "answered",
          indexing: 0,
          sections: [
            {
              question: "Where?",
              findings: [
                {
                  answer: "Lincoln",
                  citation: {
                    title: "Conference",
                    note_id: 42,
                    at: row.updated_at,
                    quote: "Held in Lincoln.",
                  },
                },
              ],
            },
          ],
        })
      : Response.json(journal([]));
  render(dashboard);
  fireEvent.click(await screen.findByLabelText("Ask Cortex"));
  fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Where?" } });
  fireEvent.click(screen.getByLabelText("Ask question"));
  await screen.findByLabelText("Follow-up source");
  fireEvent.change(screen.getByLabelText("Workspace"), { target: { value: "2" } });
  await screen.findByText("Nothing here yet");
  assert.equal(screen.queryByRole("dialog"), null);
  fireEvent.click(screen.getByLabelText("Ask Cortex"));
  assert.equal(screen.queryByLabelText("Follow-up source"), null);
  assert.equal(screen.queryByText("Lincoln"), null);
});
test("a quick note survives a failed save and retries with its original request ID", async () => {
  const posts: string[] = [];
  global.fetch = async (path, init) => {
    if (String(path).endsWith("/overview"))
      return Response.json(journal(posts.length > 1 ? [row] : []));
    assert.equal(path, "/api/workspaces/1/quick");
    posts.push(String(init?.body));
    if (posts.length === 1) throw new Error("offline");
    return Response.json(row);
  };
  render(dashboard);
  const input = (await screen.findByLabelText("Quick note")) as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: "Trees" } });
  fireEvent.click(screen.getByText("Save"));
  await screen.findByRole("alert");
  assert.equal(input.value, "Trees");
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  await screen.findByRole("button", { name: "Open Trees" });
  assert.equal(posts.length, 2);
  assert.equal(posts[0], posts[1]);
  assert.equal(input.value, "");
});

test("review completion leaves the original note in recent items", async () => {
  const calls: string[] = [];
  global.fetch = async (path, init) => {
    if (String(path).endsWith("/overview"))
      return Response.json(journal([{ ...row, review_on: calls.length ? null : "2020-01-01" }]));
    calls.push(String(path) + " " + init?.body);
    return Response.json({ review_on: null });
  };
  render(dashboard);
  fireEvent.click(await screen.findByRole("button", { name: "Finish review of Trees" }));
  await new Promise((resolve) => setImmediate(resolve));
  await screen.findByText("Recent");
  assert.equal(screen.queryByText("For review"), null);
  assert.ok(screen.getByText("Trees"));
  assert.deepEqual(calls, ['/api/workspaces/1/notes/10/review {"review_on":null}']);
});

test("a topic becomes an editable linked note only on explicit save", async () => {
  const calls: unknown[] = [];
  global.fetch = async (path, init) => {
    if (String(path).endsWith("/overview"))
      return Response.json(
        journal(calls.length === 2 ? [{ ...row, title: "Try a tree traversal" }] : [row]),
      );
    const data = JSON.parse(String(init?.body));
    calls.push(data);
    if (String(path).endsWith("/ask"))
      return Response.json({
        status: "gathered",
        indexing: 0,
        sections: [
          {
            question: data.question,
            findings: [],
            passages: [{ note_id: 10, title: "Trees", quote: "Traversal", at: row.updated_at }],
          },
        ],
      });
    assert.deepEqual(data.sources, [10]);
    assert.equal(data.text, "Try a tree traversal");
    return Response.json({ ...row, id: 13, title: data.text });
  };
  render(dashboard);
  fireEvent.click(await screen.findByLabelText("Ask Cortex"));
  fireEvent.click(screen.getByText("Gather notes"));
  fireEvent.change(screen.getByLabelText("Question"), { target: { value: "graphs" } });
  fireEvent.click(screen.getByLabelText("Ask question"));
  fireEvent.click(await screen.findByText("Make a linked note"));
  assert.deepEqual(calls, [{ question: "graphs", mode: "gather" }]);
  const field = screen.getByLabelText("Connected note") as HTMLTextAreaElement;
  assert.match(field.value, /Traversal/);
  fireEvent.change(field, { target: { value: "Try a tree traversal" } });
  fireEvent.click(screen.getByText("Save linked note"));
  await screen.findByText("Try a tree traversal");
  assert.equal(calls.length, 2);
});
test("writing surfaces earlier notes and only checked sources are linked on save", async () => {
  const writes: { sources: number[]; text: string }[] = [];
  global.fetch = async (path, init) => {
    if (String(path).endsWith("/overview"))
      return Response.json(
        journal(writes.length ? [{ ...row, title: writes[0].text }] : [row, link]),
      );
    const data = JSON.parse(String(init?.body));
    if (String(path).endsWith("/ask"))
      return Response.json({
        sections: [
          {
            passages: [
              { note_id: 10, title: "Trees", quote: "Traversal" },
              { note_id: 11, title: "NetworkX", quote: "Graph toolbox" },
            ],
          },
        ],
      });
    writes.push(data);
    return Response.json({ ...row, id: 20, title: data.text });
  };
  render(dashboard);
  const field = await screen.findByLabelText("Quick note");
  fireEvent.change(field, { target: { value: "I need a better way to traverse a graph." } });
  const suggestion = await screen.findByRole(
    "button",
    { name: /Trees Traversal Link/ },
    { timeout: 3000 },
  );
  assert.equal(writes.length, 0);
  fireEvent.click(suggestion);
  fireEvent.click(screen.getByText("Save"));
  await screen.findByText("I need a better way to traverse a graph.");
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].sources, [10]);
});

test("finishing a task changes only its own line and keeps concurrent edits safe", async () => {
  const body = "Sprint\n- [ ] Test backups\n- [ ] Review logs";
  let calls = 0;
  global.fetch = async (path, init) => {
    if (String(path).endsWith("/overview"))
      return Response.json(
        journal([{ ...row, body: calls === 2 ? body.replace("[ ] Review", "[x] Review") : body }]),
      );
    if (init?.method === "GET") return Response.json({ ...row, body });
    calls++;
    assert.equal(init?.method, "PUT");
    assert.equal(new Headers(init.headers).get("X-Cortex-Revision"), row.updated_at);
    const data = JSON.parse(String(init.body));
    assert.equal(data.body, "Sprint\n- [ ] Test backups\n- [x] Review logs");
    if (calls === 1) return Response.json({ detail: "Another edit" }, { status: 409 });
    return Response.json({ ...row, ...data });
  };
  render(dashboard);
  const checkbox = await screen.findByLabelText("Complete Review logs");
  fireEvent.click(checkbox);
  await screen.findByText("Another edit");
  assert.equal((checkbox as HTMLInputElement).checked, false);
  fireEvent.click(checkbox);
  await waitFor(() => assert.ok(!screen.queryByLabelText("Complete Review logs")));
  assert.ok(screen.getByLabelText("Complete Test backups"));
  assert.equal(calls, 2);
});
