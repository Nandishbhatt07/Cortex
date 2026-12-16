import "./browser.mjs";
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
    return Response.json([row]);
  };
  library();
  await screen.findByText("Study plan");
  click("Pin Study plan");
  await screen.findByText("Pinned for you");
  click(/^Pinned/);
  click("Unpin Study plan");
  await screen.findByText("Please retry pin");
  assert.ok(screen.getByLabelText("Unpin Study plan"));
  assert.deepEqual(calls, Array(2).fill("/api/workspaces/4/notes/1/pin"));
});

test("browsing 101 entries limits rendered rows, keeps all tags and resets for filters", async () => {
  global.fetch = async () =>
    Response.json(
      Array.from({ length: 101 }, (_, i) => ({
        ...row,
        id: i + 1,
        title: "Title " + (i + 1),
        tags: i === 100 ? ["rare"] : [],
      })),
    );
  const { container } = library();
  await screen.findByText("Title 1");
  click(/^Library/);
  assert.equal(container.querySelectorAll(".entries article").length, 40);
  click("Next");
  assert.ok(screen.getByText("Title 41"));
  click("Next");
  assert.equal(container.querySelectorAll(".entries article").length, 21);
  fireEvent.click(screen.getByTitle("Filter by rare"));
  assert.ok(screen.getByText("Title 101"));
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
