import "./browser.mjs";
import { journal } from "./fixtures";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Dashboard } from "../app/dashboard";
import { CaptureReview } from "../app/capture";
import { Sharing } from "../app/sharing";

const owner = { id: 1, name: "Reading", role: "owner" as const, owner: "alice" };
const shared = { id: 2, name: "Shared notes", role: "viewer" as const, owner: "bob" };
const user = { id: 9, username: "alice", demo: false };
const doc = {
  id: 7,
  title: "Review this",
  body: "Shared report",
  filename: "report.md",
  tags: ["review"],
  source_url: null,
  workspace_id: 2,
  updated_at: "2026-12-15T00:00:00Z",
};
const original = global.fetch;
afterEach(() => {
  cleanup();
  global.fetch = original;
});
const button = (name: string) => screen.getByRole("button", { name });
const dashboard = <Dashboard user={user} initialSpaces={[owner, shared]} onExit={() => {}} />;

test("owner invites a viewer by default, promotes them and revokes access", async () => {
  const actions: string[] = [];
  let state = "new";
  global.fetch = async (url, init) => {
    if (url === "/api/invitations") return Response.json([]);
    if (init?.method === "GET")
      return Response.json(
        state === "new" || state === "removed"
          ? []
          : [{ id: 8, role: state, username: "bob", active: true }],
      );
    actions.push([init?.method, url, init?.body].join(" "));
    state = init?.method === "DELETE" ? "removed" : JSON.parse(String(init?.body)).role;
    return new Response(null, { status: 204 });
  };
  render(<Sharing space={owner} user={user} close={() => {}} joined={() => {}} />);
  await screen.findByText("alice (you)");
  await new Promise((resolve) => setImmediate(resolve));
  fireEvent.change(screen.getByLabelText("Invite by username"), { target: { value: "bob" } });
  fireEvent.click(button("Invite"));
  fireEvent.change(await screen.findByLabelText("Role for bob"), { target: { value: "editor" } });
  await screen.findByText("Role updated.");
  await new Promise((resolve) => setImmediate(resolve));
  fireEvent.click(button("Remove"));
  await screen.findByText("Access revoked.");
  assert.deepEqual(actions, [
    'POST /api/workspaces/1/members {"username":"bob","role":"viewer"}',
    'PUT /api/workspaces/1/members/8 {"role":"editor"}',
    "DELETE /api/workspaces/1/members/8 ",
  ]);
});

test("recipient accepts an invitation and opens the shared workspace read-only", async () => {
  global.fetch = async (url) => {
    switch (String(url)) {
      case "/api/invitations":
        return Response.json([
          { id: 3, name: shared.name, role: "viewer", owner: "bob", expires_at: "2026-12-22" },
        ]);
      case "/api/invitations/3/accept":
        return Response.json({ workspace_id: 2 });
      case "/api/workspaces":
        return Response.json([owner, shared]);
      case "/api/workspaces/1/overview":
        return Response.json(journal([]));
      case "/api/workspaces/2/overview":
        return Response.json(journal([doc]));
      case "/api/workspaces/2/notes/7":
        return Response.json(doc);
      case "/api/workspaces/2/notes/7/versions":
        return Response.json([{ ...doc, id: 42, title: "Old report" }]);
      case "/api/workspaces/2/notes/7/versions/42":
        return Response.json({ ...doc, id: 42, title: "Old report", body: "Earlier report" });
      default:
        return Response.json([]);
    }
  };
  render(<Dashboard user={user} initialSpaces={[owner]} onExit={() => {}} />);
  fireEvent.click(button("Sharing & invitations"));
  fireEvent.click(await screen.findByRole("button", { name: "Invitations (1)" }));
  fireEvent.click(button("Accept"));
  await screen.findByText("View only");
  assert.equal(screen.queryByText("Add item"), null);
  assert.equal(screen.queryByLabelText("Import document"), null);
  fireEvent.click(await screen.findByRole("button", { name: "Open Review this" }));
  const reader = within(await screen.findByRole("dialog"));
  assert.equal(reader.getByRole("link").getAttribute("href"), "/api/workspaces/2/notes/7/file");
  await reader.findByText("Backlinks · 0");
  assert.equal(reader.queryByText("Save item"), null);
  assert.equal(reader.queryByText("Upload new version"), null);
  assert.equal(reader.queryByLabelText("Link to item"), null);
  fireEvent.click(button("Version history"));
  fireEvent.click(await screen.findByText("Old report"));
  await screen.findByText("Earlier report");
  assert.equal(screen.queryByText("Restore version"), null);
});

test("revocation clears an open shared item when focus returns", async () => {
  global.fetch = async (url) =>
    Response.json(
      url === "/api/workspaces"
        ? [owner]
        : url === "/api/workspaces/2/notes/7"
          ? doc
          : url === "/api/workspaces/2/overview"
            ? journal([doc])
            : String(url).endsWith("/overview")
              ? journal([])
              : [],
    );
  render(dashboard);
  fireEvent.change(screen.getByLabelText("Workspace"), { target: { value: "2" } });
  fireEvent.click(await screen.findByRole("button", { name: "Open Review this" }));
  assert.ok(await screen.findByRole("dialog"));
  fireEvent.focus(window);
  await screen.findByText(/no longer have access/);
  assert.equal(screen.queryByRole("dialog"), null);
  assert.equal(screen.queryByText("Review this"), null);
  assert.equal((screen.getByLabelText("Workspace") as HTMLSelectElement).value, "1");
});

test("capture excludes viewer destinations", () => {
  render(
    <CaptureReview
      user={user}
      spaces={[shared, owner]}
      draft={{ url: "https://example.org/", title: "Example" }}
      done={() => {}}
    />,
  );
  assert.equal(screen.getAllByRole("option").length, 1);
  assert.equal((screen.getByLabelText("Workspace") as HTMLSelectElement).value, "1");
});
