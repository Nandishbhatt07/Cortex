import "./browser.mjs";
import { journal } from "./fixtures";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Dashboard } from "../app/dashboard";
import { QuickNote } from "../app/today";
import { Conversation } from "../app/conversation";

const original = global.fetch;
afterEach(() => {
  cleanup();
  global.fetch = original;
  window.sessionStorage.clear();
});
const space = { id: 4, name: "Study", owner: "researcher", role: "owner" as const };
const row = {
  id: 1,
  title: "Study plan",
  body: "One step.",
  tags: [],
  source_url: null,
  workspace_id: 4,
  updated_at: new Date().toISOString(),
};
function library() {
  return render(
    <Dashboard
      user={{ id: 3, username: "researcher", demo: false }}
      initialSpaces={[space]}
      onExit={() => {}}
    />,
  );
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

test("pins survive a rejected unpin and stay private to the current workspace endpoint", async () => {
  const calls: string[] = [];
  global.fetch = async (url, opts) => {
    if (opts?.method === "PUT") {
      calls.push(String(url));
      return JSON.parse(String(opts.body)).pinned
        ? Response.json({ pinned: true })
        : Response.json({ detail: "Please retry pin" }, { status: 503 });
    }
    const items = [{ ...row, pinned: calls.length > 0, preview: row.body }];
    return Response.json(
      String(url).endsWith("/overview") ? journal(items) : { items, total: 1, next: null },
    );
  };
  library();
  await screen.findByText("Study plan");
  click("Pin Study plan");
  await screen.findByText("Pinned for you");
  click(/^Pinned/);
  await screen.findByLabelText("Unpin Study plan");
  click("Unpin Study plan");
  await screen.findByText("Please retry pin");
  assert.ok(screen.getByLabelText("Unpin Study plan"));
  assert.deepEqual(calls, Array(2).fill("/api/workspaces/4/notes/1/pin"));
});

test("browsing 101 entries limits rendered rows, keeps all tags and resets for filters", async () => {
  const rows = Array.from({ length: 101 }, (_, i) => ({
    ...row,
    id: i + 1,
    title: "Title " + (i + 1),
    tags: i === 100 ? ["rare"] : [],
  }));
  const seen: number[] = [];
  global.fetch = async (url, init) => {
    if (String(url).endsWith("/overview")) return Response.json(journal(rows));
    assert.equal(url, "/api/workspaces/4/browse");
    const { limit, after, tag } = JSON.parse(String(init?.body));
    assert.equal(limit, 40);
    const start = after?.id ?? 0;
    seen.push(start);
    const eligible = tag ? rows.filter((r) => r.tags.includes(tag)) : rows;
    const items = eligible
      .slice(start, start + limit)
      .map(({ body, ...r }) => ({ ...r, preview: body }));
    return Response.json({
      items,
      total: eligible.length,
      next:
        start + limit < eligible.length ? { id: start + limit, updated_at: row.updated_at } : null,
    });
  };
  const { container } = library();
  await screen.findByText("Title 1");
  click(/^Library/);
  await screen.findByText("Next");
  assert.equal(container.querySelectorAll(".entries article").length, 40);
  click("Next");
  assert.ok(await screen.findByText("Title 41"));
  click("Next");
  await screen.findByText("Title 101");
  assert.equal(container.querySelectorAll(".entries article").length, 21);
  fireEvent.click(screen.getByTitle("Filter by rare"));
  assert.ok(await screen.findByText("Title 101"));
  assert.deepEqual(seen, [0, 40, 80, 0]);
  assert.equal(container.querySelectorAll(".entries article").length, 1);
  assert.ok(!screen.queryByText("Next"));
});

test("focus writing preserves a draft, task, word count and private date", async () => {
  render(<QuickNote space={space} saved={() => {}} />);
  const field = () => screen.getByLabelText("Quick note") as HTMLTextAreaElement;
  fireEvent.change(field(), { target: { value: "Read it again" } });
  fireEvent.change(screen.getByLabelText("Revisit on"), { target: { value: "2099-01-30" } });
  field().setSelectionRange(4, 4);
  click("Focus writing");
  assert.equal(field().selectionStart, 4);
  field().setSelectionRange(field().value.length, field().value.length);
  assert.ok(screen.getByText("3 words"));
  click("Task");
  click("Close dialog");
  assert.match(field().value, /Read it again/);
  assert.ok(field().value.includes("- [ ]"));
  assert.ok(screen.getByDisplayValue("2099-01-30"));
});

test("thread title filtering stays local and preserves the draft", async () => {
  let requests = 0;
  global.fetch = async () => {
    requests++;
    return Response.json(
      ["Trees", "Graphs", "Reading", "Design", "Networks"].map((title, i) => ({
        title,
        id: i + 1,
        mode: "notes",
      })),
    );
  };
  render(<Conversation space={space} close={() => {}} initial="Compare my notes" />);
  const input = await screen.findByLabelText("Filter conversations");
  fireEvent.change(input, { target: { value: "GRAPH" } });
  await waitFor(() => assert.equal(screen.getAllByRole("option").length, 2));
  assert.ok(screen.getByText("My notes · Graphs"));
  assert.ok(screen.getByDisplayValue("Compare my notes"));
  assert.equal(requests, 1);
});

test("a late page cannot replace a new sort and a retry preserves the draft", async () => {
  let release!: (response: Response) => void;
  let requested!: () => void;
  const started = new Promise<void>((done) => {
    requested = done;
  });
  let signal: AbortSignal | null | undefined;
  let attempts = 0;
  global.fetch = async (url, init) => {
    if (String(url).endsWith("/overview")) return Response.json(journal([row]));
    assert.equal(String(url), "/api/workspaces/4/browse");
    const data = JSON.parse(String(init?.body));
    if (data.after) {
      signal = init?.signal;
      return new Promise<Response>((resolve) => {
        release = resolve;
        requested();
      });
    }
    if (data.sort === "alpha" && ++attempts === 1)
      return Response.json({ detail: "Retry this page" }, { status: 503 });
    const alpha = data.sort === "alpha";
    return Response.json({
      items: [{ ...row, title: alpha ? "Alpha" : "Date", preview: row.body }],
      total: 41,
      next: alpha ? null : { id: 1, updated_at: row.updated_at },
    });
  };
  library();
  fireEvent.change(await screen.findByLabelText("Quick note"), { target: { value: "Still here" } });
  click(/^Library/);
  fireEvent.click(await screen.findByText("Next"));
  await started;
  fireEvent.change(screen.getByLabelText("Sort items"), { target: { value: "alpha" } });
  await screen.findByText("Retry this page");
  assert.ok(signal?.aborted);
  click("Retry");
  await screen.findByText("Alpha");
  release(Response.json({ items: [], total: 0, next: null }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(screen.getByText("Alpha"));
  assert.equal(attempts, 2);
  click("Today");
  assert.ok(screen.getByDisplayValue("Still here"));
});

test("a changed task source refreshes the journal without sending a write", async () => {
  let writes = 0;
  let reads = 0;
  const old = { ...row, body: "- [ ] Keep this", updated_at: "2026-03-02T00:00:00Z" };
  const edited = { ...old, body: "- [ ] Edited", updated_at: "2026-03-02T00:00:01Z" };
  global.fetch = async (url, init) => {
    if (String(url).endsWith("/overview")) return Response.json(journal([reads++ ? edited : old]));
    if (init?.method !== "GET") writes++;
    return Response.json(edited);
  };
  library();
  fireEvent.click(await screen.findByLabelText("Complete Keep this"));
  await screen.findByText(/This task changed/);
  await screen.findByLabelText("Complete Edited");
  assert.equal(writes, 0);
});
