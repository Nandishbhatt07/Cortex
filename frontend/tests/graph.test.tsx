import "./browser.mjs";
import { graphData } from "./fixtures";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { captureTarget } from "../../extension/handoff.mjs";
import { CaptureReview, readCapture } from "../app/capture";
import { Dashboard } from "../app/dashboard";
import { neighbors } from "../app/graph";

const a = {
  id: 1,
  title: "Background reading",
  workspace_id: 1,
  body: "",
  tags: [],
  source_url: null,
  updated_at: "2026-12-14T00:00:00Z",
};
const b = { ...a, id: 2, title: "Field notes" };
const c = { ...a, id: 3, title: "Example", source_url: "https://example.org/" };
const spaces = [
  { id: 1, name: "Research", owner: "test", role: "owner" as const },
  { id: 2, name: "Personal", owner: "test", role: "owner" as const },
];
const user = { id: 5, username: "test", demo: false };
const original = global.fetch;
afterEach(() => {
  cleanup();
  global.fetch = original;
});

test("graph excludes missing items and endpoints from other workspaces", () => {
  const links = [
    { source_id: 1, target_id: 2 },
    { source_id: 3, target_id: 1 },
    { source_id: 4, target_id: 1 },
    { source_id: 1, target_id: 5 },
  ];
  const graph = neighbors(a, [a, b, c, { ...c, id: 4, workspace_id: 2 }], links);
  assert.deepEqual(graph, { incoming: [c], outgoing: [b], choices: [c] });
});

test("a saved link gives the target a backlink and disappears when removed", async () => {
  const calls: string[] = [];
  global.fetch = async (url, init) => {
    const data = graphData(String(url), [a, b, c]);
    if (data) return data;
    if (String(url).endsWith("/links")) return Response.json([]);
    if (String(url).endsWith("/suggestions")) return Response.json({ items: [], indexing: false });
    calls.push(init?.method + " " + url);
    return new Response(null, { status: 204 });
  };
  render(<Dashboard user={user} initialSpaces={spaces} onExit={() => {}} />);
  const click = async (name: string) =>
    fireEvent.click(await screen.findByRole("button", { name }));
  await screen.findByText(a.title);
  await click("Connections");
  await click("Manage links");
  fireEvent.change(await screen.findByLabelText("Link to item"), { target: { value: "2" } });
  await click("Link");
  await screen.findByRole("button", { name: "Remove link to Field notes" });
  await click("Close dialog");
  await click("Focus on Field notes");
  await click("Open Field notes");
  const editor = within(await screen.findByRole("dialog"));
  assert.ok(await editor.findByText("Backlinks · 1"));
  fireEvent.click(editor.getByText(a.title));
  await click("Remove link to Field notes");
  await screen.findByText("Links · 0");
  await click("Close dialog");
  assert.equal(screen.queryByRole("button", { name: "Focus on Field notes" }), null);
  assert.deepEqual(calls, [
    "PUT /api/workspaces/1/notes/1/links/2",
    "DELETE /api/workspaces/1/notes/1/links/2",
  ]);
});

test("extension handoff preserves URL fragments and Unicode and rejects unsafe pages", () => {
  const tab = { url: "https://example.org/reading?a=1&b=2#chap3", title: "Graphs & trees λ" };
  const handoff = new URL(captureTarget(tab).target);
  assert.equal(handoff.origin, "http://127.0.0.1:8030");
  assert.equal(handoff.search, "");
  assert.deepEqual(readCapture(handoff.hash), tab);
  for (const url of [
    "chrome://extensions",
    "javascript:alert(1)",
    "file:///test",
    "https://user:pass@example.org",
    "bad",
  ]) {
    assert.throws(() => captureTarget({ url }));
    assert.equal(readCapture("#capture?url=" + encodeURIComponent(url)), null);
  }
});

test("capture waits for review, uses the chosen workspace and reports duplicates", async () => {
  const calls: string[] = [];
  const draft = { url: "https://example.org/", title: "Sample" };
  global.fetch = async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.method, "POST");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      title: "Sample",
      source_url: draft.url,
      body: "",
      tags: ["graphs", "notes"],
    });
    return Response.json({ id: 3, title: "Example", created: false });
  };
  let selected: number | undefined;
  render(
    <CaptureReview user={user} draft={draft} spaces={spaces} done={(id) => (selected = id)} />,
  );
  fireEvent.change(screen.getByLabelText("Workspace"), { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText("Tags"), { target: { value: "graphs, notes" } });
  assert.equal(calls.length, 0);
  fireEvent.click(screen.getByText("Save bookmark"));
  await screen.findByText("Already saved");
  assert.deepEqual(calls, ["/api/workspaces/2/captures"]);
  fireEvent.click(screen.getByText("Open workspace"));
  assert.equal(selected, 2);
});

test("card shortcut focuses the selected item and a suggestion only saves on request", async () => {
  const writes: string[] = [];
  global.fetch = async (url, init) => {
    const path = String(url);
    const data = graphData(path, [a, b, c]);
    if (data) return data;
    if (path.endsWith("/links")) return Response.json([]);
    if (path.endsWith("/2/suggestions"))
      return Response.json({ items: [{ id: 3, excerpt: "An example passage" }], indexing: false });
    writes.push(init?.method + " " + path);
    return new Response(null, { status: 204 });
  };
  render(<Dashboard user={user} initialSpaces={spaces} onExit={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Connections for Field notes" }));
  await screen.findByText("An example passage");
  assert.equal((screen.getByLabelText("Start from") as HTMLSelectElement).value, "2");
  assert.deepEqual(writes, []);
  fireEvent.click(screen.getByRole("button", { name: "Shared tags" }));
  await screen.findByText("No other items share these tags.");
  fireEvent.click(screen.getByRole("button", { name: "By meaning" }));
  fireEvent.click(screen.getByRole("button", { name: "Link to Example" }));
  await screen.findByRole("button", { name: "Focus on Example" });
  assert.equal(screen.queryByRole("button", { name: "Link to Example" }), null);
  assert.deepEqual(writes, ["PUT /api/workspaces/1/notes/2/links/3"]);
  await screen.findByText("Linked to Example");
  fireEvent.click(screen.getByRole("button", { name: "Manage links" }));
  fireEvent.click(await screen.findByRole("button", { name: "Remove link to Example" }));
  await screen.findByText("Links · 0");
  fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
  await screen.findByRole("button", { name: "Link to Example" });
  assert.equal(screen.queryByText("Linked to Example"), null);
  assert.equal(screen.queryByRole("button", { name: "Focus on Example" }), null);
});

test("viewer can review suggestions but cannot create links", async () => {
  global.fetch = async (url) => {
    const data = graphData(String(url), [a, b, c]);
    if (data) return data;
    if (String(url).endsWith("/links")) return Response.json([]);
    return Response.json({ items: [{ id: 2, excerpt: "Study field notes." }], indexing: false });
  };
  render(
    <Dashboard user={user} initialSpaces={[{ ...spaces[0], role: "viewer" }]} onExit={() => {}} />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Connections for Background reading" }),
  );
  await screen.findByRole("button", { name: "Review Field notes" });
  assert.equal(screen.queryByRole("button", { name: "Link to Field notes" }), null);
  assert.equal(screen.queryByRole("button", { name: "Manage links" }), null);
});

test("changing focus cancels stale suggestions and a failed save keeps the suggestion", async () => {
  let old: AbortSignal | undefined;
  global.fetch = async (url, init) => {
    const path = String(url);
    const data = graphData(path, [a, b, c]);
    if (data) return data;
    if (path.endsWith("/links")) return Response.json([]);
    if (path.endsWith("/1/suggestions"))
      return new Promise((_, reject) => {
        old = init?.signal ?? undefined;
        old?.addEventListener("abort", () => reject(new Error("discard")));
      });
    if (path.endsWith("/2/suggestions"))
      return Response.json({ items: [{ id: 3, excerpt: "Check this." }], indexing: false });
    return Response.json({ detail: "Link could not be saved." }, { status: 409 });
  };
  render(<Dashboard user={user} initialSpaces={spaces} onExit={() => {}} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Connections for Background reading" }),
  );
  await screen.findByText("Finding related passages…");
  fireEvent.change(screen.getByLabelText("Start from"), { target: { value: "2" } });
  fireEvent.click(await screen.findByRole("button", { name: "Link to Example" }));
  await screen.findByRole("alert");
  assert.ok(old?.aborted);
  assert.ok(screen.getByRole("button", { name: "Link to Example" }));
  assert.equal(screen.queryByRole("button", { name: "Focus on Example" }), null);
});
