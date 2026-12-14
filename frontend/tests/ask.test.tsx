import "./browser.mjs";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Ask } from "../app/ask";

const space = { id: 11, name: "Library", role: "viewer" as const, owner: "alice" };
const modal = <Ask space={space} demo={false} close={() => {}} />;
const question = "When is our workshop?";
const cite = {
  title: "Events",
  note_id: 5,
  at: "2026-12-15T02:35:51.349389+05:30",
  quote: "Workshop on Tuesday.",
  fingerprint: "c".repeat(64),
};
const response = { status: "answered", answer: "Tuesday", citation: cite, indexing: 0 };
const original = global.fetch;
afterEach(() => {
  cleanup();
  global.fetch = original;
});
function ask() {
  fireEvent.change(screen.getByLabelText("Question"), { target: { value: question } });
  fireEvent.click(screen.getByLabelText("Ask question"));
}

test("viewer opens the cited revision, sees the exact passage and can return", async () => {
  const calls: string[] = [];
  global.fetch = async (url, init) => {
    calls.push(init?.method + " " + url);
    if (init?.method === "POST") {
      assert.deepEqual(JSON.parse(String(init.body)), { question });
      return Response.json(response);
    }
    return Response.json({
      title: cite.title,
      updated_at: cite.at,
      body: "<b>Original</b> " + cite.quote,
      archived: true,
      filename: "events.md",
    });
  };
  render(modal);
  ask();
  fireEvent.click(await screen.findByRole("button", { name: /Events/ }));
  await screen.findByText(/Archived version/);
  assert.equal(document.querySelector("mark")?.textContent, cite.quote);
  assert.ok(screen.getByText(/<b>Original<\/b>/));
  assert.deepEqual(calls, [
    "POST /api/workspaces/11/ask",
    "GET /api/workspaces/11/notes/5/evidence?at=" +
      encodeURIComponent(cite.at) +
      "&fingerprint=" +
      cite.fingerprint,
  ]);
  fireEvent.click(screen.getByText("Back to answer"));
  assert.equal(document.querySelector("mark")?.textContent, "Tuesday");
  fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Who?" } });
  assert.equal(screen.queryByText("Events"), null);
});

test("lost access clears the answer and quote", async () => {
  global.fetch = async (_, init) =>
    init?.method === "POST"
      ? Response.json(response)
      : Response.json({ detail: "Workspace unavailable." }, { status: 404 });
  render(modal);
  ask();
  fireEvent.click(await screen.findByRole("button", { name: /Events/ }));
  await screen.findByRole("alert");
  assert.equal(screen.queryByText("Tuesday"), null);
  assert.equal(screen.queryByText("Events"), null);
});

test("keep the draft on failure and distinguish pending indexing from missing evidence", async () => {
  let count = 0;
  global.fetch = async () =>
    ++count === 1
      ? Response.json({ detail: "Busy" }, { status: 429 })
      : Response.json({ status: "insufficient", indexing: count === 2 ? 1 : 0 });
  render(modal);
  ask();
  await screen.findByText("Busy");
  assert.ok(screen.getByDisplayValue(question));
  fireEvent.click(screen.getByLabelText("Ask question"));
  await screen.findByText(/still being indexed/);
  fireEvent.click(screen.getByLabelText("Ask question"));
  await screen.findByText(/enough evidence/);
  assert.equal(screen.queryByText(/still being indexed/), null);
});

test("leaving the workspace cancels a pending request", async () => {
  let signal: AbortSignal | null | undefined;
  global.fetch = (_, init) =>
    new Promise((_, reject) => {
      signal = init?.signal;
      signal?.addEventListener("abort", () => reject(new Error("closed")));
    });
  const view = render(modal);
  ask();
  await screen.findByText(/Checking your workspace/);
  view.unmount();
  assert.equal(signal?.aborted, true);
});

test("Enter submits a question and Shift+Enter leaves the draft open", async () => {
  let count = 0;
  global.fetch = async () => {
    count++;
    return Response.json(response);
  };
  render(modal);
  const field = screen.getByLabelText("Question");
  assert.equal(document.activeElement, field);
  fireEvent.change(field, { target: { value: question } });
  fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
  assert.equal(count, 0);
  fireEvent.keyDown(field, { key: "Enter" });
  await screen.findByRole("button", { name: /Events/ });
  assert.equal(count, 1);
});
