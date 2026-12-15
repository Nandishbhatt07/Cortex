import "./browser.mjs";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Ask } from "../app/ask";

const space = {
  id: 11,
  name: "Library",
  role: "viewer" as const,
  owner: "alice",
};
const modal = <Ask space={space} close={() => {}} />;
const question = "When is our workshop?";
const cite = {
  title: "Events",
  note_id: 5,
  at: "2026-12-15T02:35:51.349389+05:30",
  quote: "Workshop on Tuesday.",
  fingerprint: "c".repeat(64),
};
const tuesday = { answer: "Tuesday", citation: cite };
const response = {
  status: "answered",
  sections: [{ question, findings: [tuesday] }],
  indexing: 0,
};
const schedule = {
  ...cite,
  note_id: 8,
  title: "Schedule",
  quote: "Moved to Friday.",
  fingerprint: "b".repeat(64),
};

const original = global.fetch;
test("Reflect opens the correct workspace and keeps cross-workspace drafts private", async () => {
  const calls: string[] = [];
  global.fetch = async (url, init) => {
    calls.push(String(url));
    if (init?.method === "POST") {
      assert.deepEqual(JSON.parse(String(init.body)), {
        question,
        scope: "owned",
      });
      return Response.json({
        question,
        answer: "Dates changed.",
        indexing: 0,
        sources: [1],
        memories: [
          { ...cite, workspace_id: 42, workspace: "Research", number: 1 },
          { ...schedule, workspace_id: 11, workspace: "Library", number: 2 },
        ],
      });
    }
    return Response.json({
      title: cite.title,
      updated_at: cite.at,
      body: cite.quote,
      archived: false,
    });
  };
  render(
    <Ask
      space={{ ...space, role: "owner" }}
      close={() => {}}
      saved={() => {}}
    />,
  );
  fireEvent.click(screen.getByText("Reflect"));
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "owned" },
  });
  ask();
  await screen.findByText("Dates changed.");
  assert.equal(screen.queryByText("Make a linked note"), null);
  fireEvent.click(screen.getByRole("button", { name: /Events/ }));
  await screen.findByText(/Current version/);
  assert.equal(calls[0], "/api/workspaces/11/reflect");
  assert.ok(calls[1].startsWith("/api/workspaces/42/notes/5/evidence?"));
});
afterEach(() => {
  cleanup();
  global.fetch = original;
});
function ask() {
  fireEvent.change(screen.getByLabelText("Question"), {
    target: { value: question },
  });
  fireEvent.click(screen.getByLabelText("Ask question"));
}

test("viewer opens the cited revision, sees the exact passage and can return", async () => {
  const calls: string[] = [];
  global.fetch = async (url, init) => {
    calls.push(init?.method + " " + url);
    if (init?.method === "POST") {
      assert.deepEqual(JSON.parse(String(init.body)), {
        question,
        mode: "ask",
      });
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
  fireEvent.change(screen.getByLabelText("Question"), {
    target: { value: "Who?" },
  });
  assert.ok(screen.getByRole("button", { name: /Events/ }));
  fireEvent.click(screen.getByText("New topic"));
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
      : Response.json({
          status: "insufficient",
          indexing: count === 2 ? 1 : 0,
        });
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

test("compare different answers, open the second source and return to both", async () => {
  const requests: string[] = [];
  global.fetch = async (url, init) => {
    requests.push(String(url));
    if (init?.method === "POST")
      return Response.json({
        ...response,
        sections: [
          {
            question,
            findings: [tuesday, { answer: "Friday", citation: schedule }],
          },
        ],
      });
    return Response.json({
      title: schedule.title,
      updated_at: schedule.at,
      body: "Correction. " + schedule.quote,
      archived: true,
    });
  };
  render(modal);
  ask();
  await screen.findByText(/wording differs/);
  fireEvent.click(screen.getByRole("button", { name: /Schedule/ }));
  await screen.findByText(/Archived version/);
  assert.ok(requests[1].includes("/notes/8/evidence?"));
  assert.ok(requests[1].includes("fingerprint=" + schedule.fingerprint));
  assert.equal(document.querySelector("mark")?.textContent, schedule.quote);
  fireEvent.click(screen.getByText("Back to answer"));
  assert.deepEqual(
    Array.from(document.querySelectorAll("strong"), (e) => e.textContent),
    ["Tuesday", "Friday"],
  );
});

test("identical answers share a heading and retain both citations", async () => {
  global.fetch = async () =>
    Response.json({
      ...response,
      sections: [
        {
          question,
          findings: [
            tuesday,
            {
              answer: "Tuesday",
              citation: { ...schedule, quote: "Starts Tuesday." },
            },
          ],
        },
      ],
    });
  render(modal);
  ask();
  await screen.findByText(/2 sources/);
  assert.equal(document.querySelectorAll("strong").length, 1);
  assert.ok(screen.getByRole("button", { name: /Schedule/ }));
  assert.ok(screen.getByRole("button", { name: /Events/ }));
  assert.equal(screen.queryByText(/wording differs/), null);
});

test("a missing answer is labeled under its own question", async () => {
  global.fetch = async () =>
    Response.json({
      ...response,
      sections: [
        response.sections[0],
        { question: "Who is the organizer?", findings: [] },
      ],
    });
  render(modal);
  fireEvent.change(screen.getByLabelText("Question"), {
    target: { value: question + " Who is the organizer?" },
  });
  fireEvent.click(screen.getByLabelText("Ask question"));
  await screen.findByText(/evidence for this question/);
  assert.ok(screen.getByText("Who is the organizer?"));
  assert.ok(screen.getByRole("button", { name: /Events/ }));
});

test("long reflections with several questions can be explored as one topic", async () => {
  const draft =
    "When do I focus? What distracts me? Which habits should I keep?";
  let submitted;
  global.fetch = async (_, init) => {
    submitted = JSON.parse(String(init?.body));
    return Response.json({
      status: "gathered",
      indexing: 0,
      sections: [
        {
          question: draft,
          findings: [],
          passages: [cite, schedule],
          recurring: ["workshop"],
        },
      ],
    });
  };
  render(modal);
  fireEvent.change(screen.getByLabelText("Question"), {
    target: { value: draft },
  });
  fireEvent.click(screen.getByLabelText("Ask question"));
  await screen.findByText(/Across these sources/);
  assert.deepEqual(submitted, { question: draft, mode: "ask" });
  assert.ok(screen.getByText(/From your notes/));
});
test("only the selected source ID accompanies a follow-up, and a new topic clears it", async () => {
  const posts: unknown[] = [];
  global.fetch = async (_, init) => {
    posts.push(JSON.parse(String(init?.body)));
    return Response.json(response);
  };
  render(modal);
  ask();
  const field = screen.getByLabelText("Question") as HTMLTextAreaElement;
  const select = (await screen.findByLabelText(
    "Follow-up source",
  )) as HTMLSelectElement;
  assert.equal(select.value, "5");
  assert.equal(field.value, "");
  fireEvent.change(field, { target: { value: "Where is it?" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await screen.findByDisplayValue("");
  fireEvent.click(screen.getByText("New topic"));
  assert.equal(screen.queryByLabelText("Follow-up source"), null);
  ask();
  await screen.findByLabelText("Follow-up source");
  assert.deepEqual(posts, [
    { question, mode: "ask" },
    { question: "Where is it?", context_id: 5, mode: "ask" },
    { question, mode: "ask" },
  ]);
});

test("ambiguous answers require a source selection and a denied follow-up clears it", async () => {
  let body;
  global.fetch = async (_, init) => {
    body = JSON.parse(String(init?.body));
    if (body.context_id)
      return Response.json({ detail: "Access lost" }, { status: 404 });
    return Response.json({
      ...response,
      sections: [
        {
          question,
          findings: [tuesday, { answer: "Friday", citation: schedule }],
        },
      ],
    });
  };
  render(modal);
  ask();
  const select = (await screen.findByLabelText(
    "Follow-up source",
  )) as HTMLSelectElement;
  assert.equal(select.value, "");
  fireEvent.change(select, { target: { value: "8" } });
  fireEvent.change(screen.getByLabelText("Question"), {
    target: { value: "Where?" },
  });
  fireEvent.click(screen.getByLabelText("Ask question"));
  await screen.findByText("Access lost");
  assert.deepEqual(body, { question: "Where?", context_id: 8, mode: "ask" });
  assert.equal(screen.queryByLabelText("Follow-up source"), null);
  assert.equal(screen.queryByText("Tuesday"), null);
});

test("a suspended tab cannot submit an expired context", async () => {
  const posts: unknown[] = [];
  global.fetch = async (_, init) => {
    posts.push(JSON.parse(String(init?.body)));
    return Response.json(response);
  };
  render(modal);
  ask();
  await screen.findByLabelText("Follow-up source");
  const now = Date.now;
  try {
    Date.now = () => now() + 301000;
    ask();
    assert.deepEqual(posts, [
      { question, mode: "ask" },
      { question, mode: "ask" },
    ]);
  } finally {
    Date.now = now;
  }
});
