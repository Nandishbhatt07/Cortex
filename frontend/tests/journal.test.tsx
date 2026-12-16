import "./browser.mjs";
import { journal } from "./fixtures";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  Connection,
  JournalDays,
  draftKey,
  readDraft,
  writeDraft,
  clearDrafts,
} from "../app/journal";
import { useState } from "react";
import { firstShelves } from "../app/browsing";
import { QuickNote, Today, calendarDay } from "../app/today";

const original = global.fetch;
afterEach(() => {
  cleanup();
  global.fetch = original;
  window.sessionStorage.clear();
});
const space = { id: 23, name: "Study", role: "owner" as const, owner: "alice" };
const row = {
  id: 12,
  workspace_id: 23,
  title: "Original",
  body: "Memory",
  tags: ["coding"],
  source_url: null,
  updated_at: new Date(2026, 0, 1, 7, 30).toISOString(),
};

test("the week crosses a year, uses local dates and skips future days", () => {
  const dates: string[] = [];
  render(
    <JournalDays
      today="2026-01-01"
      selected="2026-01-01"
      days={["2026-01-01"]}
      choose={(d) => dates.push(d)}
    />,
  );
  assert.ok(
    screen.getByRole("button", { name: /activity/ }).getAttribute("aria-current") === "date",
  );
  fireEvent.click(screen.getByLabelText("Previous week"));
  fireEvent.click(screen.getByLabelText("Next week"));
  assert.deepEqual(dates, ["2025-12-25"]);
});

test("past dates open a real note and returning preserves the pending thought", async () => {
  const opened: number[] = [];
  const yesterday = calendarDay(new Date(), -1);
  global.fetch = async (url, init) => {
    assert.equal(url, "/api/workspaces/23/browse");
    assert.equal(JSON.parse(String(init?.body)).day, yesterday);
    return Response.json({ items: [{ ...row, preview: row.body }], total: 1, next: null });
  };
  function Journal() {
    const day = calendarDay(new Date());
    const [past, choose] = useState("");
    return (
      <Today
        active
        info={journal([])}
        day={day}
        selectedDay={past || day}
        choose={choose}
        shelves={firstShelves}
        setShelves={() => {}}
        refreshing={false}
        revision={0}
        space={space}
        open={(item) => opened.push(item.id)}
        saved={() => {}}
        graph={() => {}}
        schedule={() => {}}
        dirty={() => {}}
        library={() => {}}
      />
    );
  }
  render(<Journal />);
  fireEvent.change(screen.getByLabelText("Quick note"), { target: { value: "Tomorrow" } });
  fireEvent.change(screen.getByLabelText("Go to date"), { target: { value: yesterday } });
  assert.ok(screen.getByText("Last edited on this day"));
  fireEvent.click(await screen.findByText("Original"));
  assert.deepEqual(opened, [12]);
  fireEvent.click(screen.getByText("Back to today"));
  assert.ok(screen.getByDisplayValue("Tomorrow"));
});

test("an uncertain save survives a reload with its request id, links and private date", async () => {
  const key = draftKey(17, 23);
  writeDraft(key, { text: "Follow up", ids: [12], date: "2099-01-15", request: "" });
  let sent: string[] = [];
  global.fetch = async (_, init) => {
    sent.push(String(init?.body));
    if (sent.length === 1) throw new Error("lost");
    return Response.json(row);
  };
  const form = <QuickNote space={space} saved={() => {}} items={[row]} storageKey={key} />;
  const instance = render(form);
  fireEvent.click(screen.getByText("Save"));
  await screen.findByRole("alert");
  instance.unmount();
  render(form);
  await screen.findByText(/Draft restored/);
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() =>
    assert.equal((screen.getByLabelText("Quick note") as HTMLTextAreaElement).value, ""),
  );
  assert.equal(sent.length, 2);
  assert.equal(sent[0], sent[1]);
  assert.deepEqual(JSON.parse(sent[0]).sources, [12]);
  assert.equal(JSON.parse(sent[0]).review_on, "2099-01-15");
  assert.equal(readDraft(key), undefined);
});

test("drafts stay per-account and workspace, and sign-out cleanup is scoped", () => {
  const draft = { text: "Only me", request: "", date: "", ids: [] };
  writeDraft(draftKey(1, 2), draft);
  writeDraft(draftKey(11, 2), draft);
  assert.equal(readDraft(draftKey(1, 3)), undefined);
  assert.equal(readDraft(draftKey(2, 2)), undefined);
  clearDrafts(1);
  assert.equal(readDraft(draftKey(1, 2)), undefined);
  assert.deepEqual(readDraft(draftKey(11, 2)), draft);
});

test("readiness distinguishes an outage from a recovering server", async () => {
  let n = 0;
  global.fetch = async (url) => {
    assert.equal(url, "/health/ready");
    if (++n === 1) throw new Error("unreachable");
    if (n === 2) return Response.json({ status: "unavailable" }, { status: 503 });
    return Response.json({ status: "ready" });
  };
  render(<Connection />);
  await screen.findByText("Server offline");
  fireEvent.click(screen.getByText("Retry"));
  await screen.findByText("Server not ready");
  fireEvent.click(screen.getByText("Retry"));
  await screen.findByText("Server connected");
});
