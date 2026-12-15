import "./browser.mjs";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Conversation } from "../app/conversation";
import { Recovery } from "../app/recovery";
import { Pattern } from "../app/today";

const original = global.fetch;
afterEach(() => {
  cleanup();
  global.fetch = original;
});
const space = { id: 17, name: "Writing", role: "owner" as const, owner: "ada" };
const close = () => {};
const type = (field: string, value: string) =>
  fireEvent.change(screen.getByLabelText(field), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

test("resume a chat, send a follow-up against the last turn, and delete", async () => {
  const previous = { id: 4, mode: "general", title: "Study" };
  const turn = {
    id: 7,
    question: "Which subject?",
    answer: "**Algorithms** <b>literal</b>",
    sources: [],
    created_at: new Date().toISOString(),
  };
  const requests: unknown[][] = [];
  global.fetch = async (url, init) => {
    requests.push([url, init?.method, init?.body && JSON.parse(String(init.body))]);
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    if (init?.method === "POST")
      return Response.json({ thread: 4, turn: { ...turn, id: 8, answer: "Queues" } });
    return Response.json(String(url).endsWith("/4") ? [turn] : [previous]);
  };
  render(<Conversation space={space} close={close} />);
  await screen.findByText("General · Study");
  type("Conversation history", "4");
  assert.equal((await screen.findByText("Algorithms")).tagName, "STRONG");
  assert.ok(screen.getByText(/<b>literal<\/b>/));
  type("Message", "What topic?");
  click("Send message");
  await screen.findByText("Queues");
  assert.deepEqual(requests[2], [
    "/api/workspaces/17/chats",
    "POST",
    { question: "What topic?", mode: "general", thread: 4, after: 7 },
  ]);
  click("Delete conversation");
  await waitFor(() => assert.ok(!screen.queryByText("Queues")));
  assert.equal(requests[3][1], "DELETE");
});

test("general model failures preserve the question", async () => {
  global.fetch = async (_, init) =>
    init?.method === "POST"
      ? Response.json({ detail: "Unavailable" }, { status: 503 })
      : Response.json([]);
  render(<Conversation space={space} close={close} />);
  await waitFor(() => assert.ok(!screen.queryByRole("status")));
  click("General");
  type("Message", "Explain a heap.");
  click("Send message");
  await screen.findByRole("alert");
  assert.ok(screen.getByDisplayValue("Explain a heap."));
});

test("personal pattern excludes older entries and suggests a comparison", () => {
  const now = new Date(2026, 11, 15, 12);
  const item = {
    id: 1,
    workspace_id: 17,
    title: "Morning",
    body: "",
    source_url: null,
    tags: ["practice"],
    updated_at: now.toISOString(),
  };
  let prompt = "";
  render(
    <Pattern
      items={[
        item,
        { ...item, id: 2, title: "Evening" },
        { ...item, id: 3, title: "Old", updated_at: new Date(2026, 11, 8, 12).toISOString() },
      ]}
      now={now}
      explore={(text) => (prompt = text)}
    />,
  );
  assert.ok(screen.getByText(/2 entries tagged #practice/));
  click("Explore this pattern");
  assert.match(prompt, /Morning.*Evening/);
  assert.doesNotMatch(prompt, /Old/);
});

test("issue code and reset via separate forms", async () => {
  const sent: unknown[][] = [];
  global.fetch = async (url, init) => {
    sent.push([url, JSON.parse(String(init?.body))]);
    return sent.length === 1
      ? Response.json({ code: "saved-code" })
      : new Response(null, { status: 204 });
  };
  const view = render(<Recovery close={close} />);
  type("Current password", "current-test-pass");
  click("Generate recovery code");
  await screen.findByText("saved-code");
  view.unmount();
  render(<Recovery reset close={close} />);
  type("Username", "ada");
  type("Recovery code", "saved-code");
  type("New password", "replacement-pass");
  click("Reset password");
  await screen.findByText("Back to sign in");
  assert.deepEqual(sent, [
    ["/api/auth/recovery-code", { password: "current-test-pass" }],
    ["/api/auth/recover", { username: "ada", code: "saved-code", password: "replacement-pass" }],
  ]);
});
