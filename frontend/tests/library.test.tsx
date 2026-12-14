import "./browser.mjs";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

test("search combines type, tag, body and source filters without mutating the library", () => {
  const items = [row, link, extra];
  assert.deepEqual(filterItems(items, "Bookmarks", "graphs", "X.ORG"), [link]);
  assert.deepEqual(filterItems(items, "Notes", "graphs", "traversal"), [row]);
  assert.deepEqual(filterItems(items, "Library", "graphs", "papers"), []);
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
      { id: 1, name: "Research" },
      { id: 2, name: "Reading" },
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
      : Response.json([]);
  render(dashboard);
  assert.ok(screen.getByRole("status"));
  fireEvent.change(screen.getByLabelText("Workspace"), { target: { value: "2" } });
  await screen.findByText("Nothing here yet");
  resolveFirst(Response.json([row]));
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
    return Response.json([row]);
  };
  render(dashboard);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByText("Retry"));
  assert.ok(await screen.findByText("Trees"));
});
