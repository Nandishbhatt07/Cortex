import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Maximize2,
  Bell,
  Bookmark,
  Check,
  FileText,
  Files,
  Network,
  Undo2,
  ListTodo,
  Link2,
} from "lucide-react";
import { api, collection, Item, message, Workspace, Summary } from "./library";

import { firstShelves, Overview, Task, usePages, zone } from "./browsing";
import { Modal, WordCount } from "./shared";
import { JournalDays, calendarDay, readDraft, writeDraft } from "./journal";
export { calendarDay } from "./journal";

type Memory = { note_id: number; title: string; quote: string };

function useRecall(space: number, text: string) {
  const [matches, setMatches] = useState<Memory[]>([]);
  const [failure, setFailure] = useState(false);
  // Only the current paragraph goes to the local workspace. Unsaved text is never indexed.
  const paragraph = Array.from(
    text
      .trim()
      .split(/\n\s*\n/)
      .at(-1) || "",
  )
    .slice(-256)
    .join("")
    .trim();
  useEffect(() => {
    setMatches([]);
    setFailure(false);
    if (paragraph.length < 12) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const result = await api<{ sections: { passages?: Memory[] }[] }>(
          "/api/workspaces/" + space + "/ask",
          "POST",
          { question: paragraph, mode: "gather" },
          controller.signal,
        );
        if (!controller.signal.aborted) setMatches(result.sections[0]?.passages?.slice(0, 3) || []);
      } catch {
        if (!controller.signal.aborted) setFailure(true);
      }
    }, 700);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [space, paragraph]);
  return { matches, failure };
}

export function QuickNote({
  space,
  sources = [],
  saved,
  initial = "",
  dirty,
  suggest = false,
  storageKey,
  items = [],
}: {
  space: Workspace;
  sources?: number[];
  saved: (item: Item) => void;
  initial?: string;
  suggest?: boolean;
  storageKey?: string;
  items?: Item[];
  dirty?: (value: boolean) => void;
}) {
  const [focus, setFocus] = useState(false);
  const [restored] = useState(() => readDraft(storageKey));
  const [text, setText] = useState(restored?.text ?? initial);
  const [date, setDate] = useState(restored?.date ?? "");
  const [stored, setStored] = useState(true);
  const [recovered, setRecovered] = useState(!!restored);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const receipt = useRef<string>(restored?.request ?? "");
  const connected = sources.length > 0;
  const shared = space.role === "editor";
  const input = useRef<HTMLTextAreaElement>(null);
  const cursor = useRef<{ start: number; end: number; scroll: number } | null>(null);
  function switchWriter(expanded: boolean) {
    const field = input.current;
    if (field)
      cursor.current = {
        start: field.selectionStart,
        end: field.selectionEnd,
        scroll: field.scrollTop,
      };
    setFocus(expanded);
  }
  useEffect(() => {
    const field = input.current,
      position = cursor.current;
    if (!field || !position) return;
    cursor.current = null;
    field.focus({ preventScroll: true });
    field.setSelectionRange(position.start, position.end);
    field.scrollTop = position.scroll;
  }, [focus]);
  const [selected, setSelected] = useState<Memory[]>(() =>
    (restored?.ids ?? []).flatMap((id) => {
      const item = items.find((it) => it.id === id);
      return [
        {
          note_id: id,
          title: item?.title ?? "Unavailable source",
          quote: item ? item.body.slice(0, 180) : "Unlink this source if the save fails.",
        },
      ];
    }),
  );
  useEffect(() => {
    const controller = new AbortController();
    for (const id of restored?.ids ?? []) {
      if (items.some((i) => i.id === id)) continue;
      api<Item>(collection(space.id) + "/" + id, "GET", undefined, controller.signal)
        .then((row) => {
          if (!controller.signal.aborted)
            setSelected((current) =>
              current.map((m) =>
                m.note_id === id ? { ...m, title: row.title, quote: row.body.slice(0, 180) } : m,
              ),
            );
        })
        .catch(() => {}); // Preserve the unavailable source for retry or removal.
    }
    return () => controller.abort();
  }, [restored, space.id]);
  useEffect(() => {
    if (!storageKey) return;
    const ok = writeDraft(storageKey, {
      text,
      date,
      ids: selected.map((m) => m.note_id),
      request: receipt.current,
    });
    setStored(ok);
    dirty?.(!!text.trim());
    if (!text.trim()) setRecovered(false);
  }, [text, date, selected, storageKey]);
  const { matches, failure } = useRecall(space.id, suggest && !connected ? text : "");
  const options = [
    ...selected,
    ...matches.filter((m) => !selected.some((s) => s.note_id === m.note_id)),
  ];
  function insertTask() {
    const field = input.current!;
    const prefix = text.slice(0, field.selectionStart);
    const insert = (prefix && !prefix.endsWith("\n") ? "\n" : "") + "- [ ] ";
    const next = prefix + insert + text.slice(field.selectionStart);
    if (next.length > 100000) return;
    receipt.current = "";
    setText(next);
    dirty?.(true);
    field.focus();
    queueMicrotask(() =>
      field.setSelectionRange(prefix.length + insert.length, prefix.length + insert.length),
    );
  }
  useEffect(() => {
    if (!text.trim()) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [!!text.trim()]);
  async function submit() {
    if (!text.trim() || busy) return;
    if (text.trim().length > 100000) {
      setError("Shorten this note to 100,000 characters.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      receipt.current ||= crypto.randomUUID();
      if (storageKey)
        setStored(
          writeDraft(storageKey, {
            text,
            date,
            ids: selected.map((m) => m.note_id),
            request: receipt.current,
          }),
        );
      const item = await api<Item>("/api/workspaces/" + space.id + "/quick", "POST", {
        request_id: receipt.current,
        text,
        review_on: date || null,
        sources: connected ? sources : selected.map((s) => s.note_id),
      });
      if (storageKey) writeDraft(storageKey);
      setSelected([]);
      setFocus(false);
      receipt.current = "";
      setText("");
      setDate("");
      dirty?.(false);
      saved(item);
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  const form = (
    <form
      className={focus ? "jot focusWriter" : "jot"}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <textarea
        ref={input}
        aria-label={connected ? "Connected note" : "Quick note"}
        rows={connected ? 6 : 2}
        readOnly={busy}
        maxLength={100000}
        placeholder={
          connected ? "What do these ideas have in common?" : "What do you want to remember?"
        }
        value={text}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submit();
          }
        }}
        onChange={(e) => {
          receipt.current = "";
          setText(e.target.value);
          if (!e.target.value.trim()) setSelected([]);
          dirty?.(!!e.target.value.trim());
          setError("");
        }}
      />
      <div className="jotActions">
        <label className={date ? "scheduled" : ""} title="Choose a private review date">
          <Bell />
          {date || "Revisit"}
          <input
            type="date"
            aria-label="Revisit on"
            value={date}
            disabled={busy}
            min={restored && date === restored.date ? undefined : calendarDay(new Date())}
            onChange={(e) => {
              receipt.current = "";
              setDate(e.target.value);
            }}
          />
        </label>
        {!connected && (
          <button type="button" className="addTask" onClick={insertTask} disabled={busy}>
            <ListTodo />
            Task
          </button>
        )}
        {!connected && !focus && (
          <button
            type="button"
            className="addTask expandJot"
            title="Focus writing"
            aria-label="Focus writing"
            disabled={busy}
            onClick={() => switchWriter(true)}
          >
            <Maximize2 />
            <span>Focus</span>
          </button>
        )}
        {focus ? (
          <WordCount text={text} />
        ) : (
          !date && !connected && <small>Use #tags to organize</small>
        )}
        <button className="primary" disabled={busy || !text.trim()} title="Ctrl + Enter">
          {busy ? "Saving…" : connected ? "Save linked note" : "Save"}
        </button>
      </div>
      {failure && <small role="status">Related notes unavailable. You can still save.</small>}
      {options.length > 0 && (
        <section className="recall">
          <h3>Related to this thought</h3>
          {options.map((m) => {
            const linked = selected.some((s) => s.note_id === m.note_id);
            return (
              <button
                key={m.note_id}
                type="button"
                className="suggestLink"
                disabled={busy || (!linked && selected.length >= 10)}
                aria-pressed={linked}
                onClick={() => {
                  receipt.current = "";
                  setSelected(
                    linked ? selected.filter((s) => s.note_id !== m.note_id) : [...selected, m],
                  );
                }}
              >
                <span>
                  <b>{m.title}</b>
                  {m.quote !== m.title && <small>{m.quote}</small>}
                </span>
                {linked ? (
                  <>
                    <Check />
                    Linked on save
                  </>
                ) : (
                  <>
                    <Link2 />
                    Link
                  </>
                )}
              </button>
            );
          })}
        </section>
      )}
      {(shared || text.trim()) && (
        <small className="saveTo">
          {storageKey &&
            text.trim() &&
            (stored
              ? recovered
                ? "Draft restored · "
                : "Draft in this tab · "
              : "Draft storage unavailable · ")}
          {busy ? "Saving to " : "Save to "}
          {space.name}
          {shared ? " · shared workspace" : ""}
          {connected
            ? " · " + sources.length + (sources.length === 1 ? " linked source" : " linked sources")
            : ""}
        </small>
      )}
      {error && <p role="alert">{error}</p>}
    </form>
  );
  return focus ? (
    <Modal
      title="Focus writing"
      close={() => {
        if (!busy) switchWriter(false);
      }}
    >
      {form}
    </Modal>
  ) : (
    form
  );
}

export function Pattern({
  pattern,
  explore,
}: {
  pattern: Overview["pattern"];
  explore: (text: string) => void;
}) {
  const { entries, days, pending } = pattern;
  if (entries < 2 && !pending) return null;
  const tag = pattern.tag ? " tagged #" + pattern.tag : "";
  const names = pattern.names.map((title) => "\u201c" + title + "\u201d").join(", ");
  const question = pending
    ? "Looking at " +
      names +
      ", which open task should I tackle first and why? Check for deadlines and dependencies. Separate evidence from suggestions."
    : "Compare " +
      names +
      ". What connections or changes in my thinking do my notes support? What is still unresolved?";
  return (
    <section className="pattern">
      <h3>In the last seven days</h3>
      <p>
        {entries} {entries === 1 ? "entry" : "entries"}
        {tag} {entries === 1 ? "was" : "were"} edited
        {days > 1 ? " across " + days + " days" : ""}.{" "}
        {pending > 0 &&
          (pending === 1 ? "One task is still open." : pending + " tasks are still open.")}
      </p>
      <button className="text" onClick={() => explore(question)}>
        {pending ? "Review priorities" : "Explore this pattern"}
        <ArrowUpRight />
      </button>
    </section>
  );
}

type Props = {
  pin?: (item: Summary) => React.ReactNode;
  insight?: (text: string) => void;
  storageKey?: string;
  active: boolean;
  info: Overview;
  day: string;
  selectedDay: string;
  choose: (day: string) => void;
  shelves: typeof firstShelves;
  setShelves: React.Dispatch<React.SetStateAction<typeof firstShelves>>;
  refreshing: boolean;
  revision: number;
  space: Workspace;
  open: (item: Pick<Item, "id">) => void;
  graph: (item: Summary) => void;
  saved: (item: Item) => void;
  library: () => void;
  schedule: () => void;
  dirty: (value: boolean) => void;
};

export function Today({
  pin,
  insight,
  storageKey,
  active,
  info,
  day,
  selectedDay,
  choose,
  shelves,
  setShelves,
  refreshing,
  revision,
  space,
  open,
  graph,
  saved,
  library,
  schedule,
  dirty,
}: Props) {
  const now = new Date(day + "T12:00:00");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<number>();
  useEffect(() => {
    if (!last) return;
    const timer = setTimeout(() => setLast(undefined), 4000);
    return () => clearTimeout(timer);
  }, [last]);
  const browsing = active && selectedDay !== day;
  const history = usePages(
    browsing ? "/api/workspaces/" + space.id + "/browse" : "",
    { day: selectedDay, zone: zone() },
    revision,
  );
  const entries = history.data?.items ?? [];
  const tasks = info.tasks;
  const { items } = info;
  const pinned = items.filter((i) => i.shelf === "pinned");
  const recent = items.filter((i) => i.shelf === "recent");
  const due = items.filter((i) => i.shelf === "due");
  const later = items.filter((i) => i.shelf === "later");
  const revisit = items.find((i) => i.shelf === "revisit");
  useEffect(() => {
    if (refreshing) return;
    for (const key of ["tasks", "due", "later"] as const) {
      const count =
        key === "tasks" ? info.task_count : key === "due" ? info.due_count : info.later_count;
      if (shelves[key] && shelves[key] >= count)
        setShelves((s) => ({ ...s, [key]: Math.max(0, s[key] - 10) }));
    }
  }, [info, refreshing, shelves, setShelves]);

  function pager(key: "tasks" | "due" | "later", count: number) {
    if (count <= 10 && !shelves[key]) return null;
    const offset = shelves[key];
    const move = (step: number) => setShelves((s) => ({ ...s, [key]: offset + step }));
    return (
      <div className="pagination">
        <button
          type="button"
          className="text"
          disabled={refreshing || !offset}
          onClick={() => move(-10)}
        >
          Previous
        </button>
        <small>
          {offset + 1} - {Math.min(offset + 10, count)} of {count}
        </small>
        <button
          type="button"
          className="text"
          disabled={refreshing || offset + 10 >= count}
          onClick={() => move(10)}
        >
          Next
        </button>
      </div>
    );
  }
  async function finishTask(task: Task) {
    setError("");
    setBusy(true);
    try {
      const item = await api<Item>(collection(space.id) + "/" + task.note_id);
      const parts = item.body.split(/(\r\n|\r|\n)/);
      const line = (task.line_no - 1) * 2;
      if (
        new Date(item.updated_at).getTime() !== new Date(task.updated_at).getTime() ||
        !/^[ \t]*[-*] \[ \][ \t]+\S/.test(parts[line] ?? "") ||
        item.source_url ||
        item.filename
      ) {
        schedule();
        throw new Error("This task changed. Check the refreshed list before completing it.");
      }
      parts[line] = parts[line].replace("[ ]", "[x]");
      const body = parts.join("");
      const title =
        item.title === item.body.split(/\r?\n/)[0] ? body.split(/\r?\n/)[0] : item.title;
      const row = await api<Item>(
        collection(space.id) + "/" + item.id,
        "PUT",
        { title, body, tags: item.tags, source_url: null },
        undefined,
        task.updated_at,
      );
      saved({ ...row, review_on: item.review_on });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function update(item: Summary, value: string | null) {
    setBusy(true);
    setError("");
    try {
      await api(collection(space.id) + "/" + item.id + "/review", "PUT", {
        review_on: value,
      });
      schedule();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  function row(item: Summary) {
    const Icon = item.filename ? Files : item.source_url ? Bookmark : FileText;
    const date = new Date(item.updated_at);
    const time =
      calendarDay(date) === day
        ? date.toLocaleTimeString(undefined, {
            hour: "numeric",
            minute: "2-digit",
          })
        : date.toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
          });
    return (
      <div className="journalRow" key={item.id}>
        <button
          className="journalTitle"
          aria-label={"Open " + item.title}
          onClick={() => open(item)}
        >
          <Icon />
          <span>{item.title}</span>
        </button>
        {item.review_on ? (
          <time>
            {item.review_on === day
              ? "Today"
              : new Date(item.review_on + "T12:00:00").toLocaleDateString(undefined, {
                  day: "numeric",
                  month: "short",
                })}
          </time>
        ) : (
          <time title={date.toLocaleString()}>{item.id === last ? "Saved" : time}</time>
        )}
        {item.review_on && (
          <button
            className="icon finish"
            aria-label={"Finish review of " + item.title}
            title="Finish review"
            disabled={busy}
            onClick={() => void update(item, null)}
          >
            <Check />
          </button>
        )}
        <button
          className="icon"
          aria-label={"Revisit tomorrow " + item.title}
          title="Revisit tomorrow"
          disabled={busy}
          onClick={() => void update(item, calendarDay(now, 1))}
        >
          <Bell />
        </button>
        {pin?.(item)}
        <button
          className="icon"
          title="View connections"
          aria-label={"Connections for " + item.title}
          onClick={() => graph(item)}
        >
          <Network />
        </button>
      </div>
    );
  }

  return (
    <section className="journal" hidden={!active}>
      {active && (
        <JournalDays today={day} selected={selectedDay} days={info.activity} choose={choose} />
      )}
      {browsing && (
        <section className="pastEntries">
          <h2>Last edited on this day</h2>
          {entries.map((item) => (
            <article key={item.id}>
              <button onClick={() => open(item)}>
                <time>
                  {new Date(item.updated_at).toLocaleTimeString(undefined, {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </time>
                <span>
                  <strong>{item.title}</strong>
                  {item.preview !== item.title && (
                    <span>
                      {item.preview.startsWith(item.title + "\n")
                        ? item.preview.slice(item.title.length + 1, 320)
                        : item.preview.slice(0, 280)}
                    </span>
                  )}
                  {!!item.tags.length && (
                    <small>{item.tags.map((tag) => "#" + tag).join("   ")}</small>
                  )}
                </span>
              </button>
            </article>
          ))}
          {history.pending ? (
            <small role="status">Loading day...</small>
          ) : history.error ? (
            <p role="alert">
              {history.error}{" "}
              <button className="text" onClick={history.retry}>
                Retry
              </button>
            </p>
          ) : (
            !entries.length && <p>No current items were last edited on this date.</p>
          )}
          {(history.index > 0 || history.data?.next) && (
            <div className="pagination">
              <button
                className="text"
                disabled={!history.index || history.pending}
                onClick={history.back}
              >
                Previous
              </button>
              <span>Page {history.index + 1}</span>
              <button
                className="text"
                disabled={!history.data?.next || history.pending}
                onClick={history.forward}
              >
                Next
              </button>
            </div>
          )}
          <button className="text" onClick={() => choose("")}>
            Back to today
          </button>
        </section>
      )}
      {space.role !== "viewer" && (
        <div hidden={browsing}>
          <QuickNote
            storageKey={storageKey}
            space={space}
            suggest={active && !browsing && info.total > 0}
            dirty={dirty}
            saved={(item) => {
              setLast(item.id);
              saved(item);
            }}
          />
        </div>
      )}
      {active && !browsing && (
        <>
          {error && <p role="alert">{error}</p>}
          {insight && <Pattern pattern={info.pattern} explore={insight} />}
          {pinned.length > 0 && (
            <section className="pinnedList">
              <h2>Pinned for you</h2>
              {pinned.slice(0, 5).map(row)}
              {pinned.length > 5 && <small>Open Pinned in the sidebar to see all your pins.</small>}
            </section>
          )}
          {tasks.length > 0 && (
            <section className="tasks">
              <h2>Open tasks</h2>
              {tasks.map((task) => (
                <div key={task.note_id + "-" + task.line_no}>
                  {space.role !== "viewer" && (
                    <input
                      type="checkbox"
                      checked={false}
                      disabled={busy || refreshing}
                      aria-label={"Complete " + task.label}
                      onChange={() => void finishTask(task)}
                    />
                  )}
                  <button onClick={() => open({ id: task.note_id })}>{task.label}</button>
                </div>
              ))}
              {pager("tasks", info.task_count)}
            </section>
          )}
          {due.length > 0 && (
            <section>
              <h2>For review</h2>
              {due.map(row)}
              {pager("due", info.due_count)}
            </section>
          )}
          {later.length > 0 && (
            <details className="later">
              <summary>Upcoming reviews · {info.later_count}</summary>
              {later.map(row)}
              {pager("later", info.later_count)}
            </details>
          )}
          {last && items.some((i) => i.id === last && i.review_on) && (
            <small role="status">Note saved and scheduled for review.</small>
          )}
          {revisit && !due.length && (
            <section className="memory">
              <div className="memoryTitle">
                <h2>
                  <Undo2 /> From your library
                </h2>
                {info.older_count > 1 && (
                  <button
                    className="text"
                    disabled={refreshing}
                    onClick={() =>
                      setShelves((s) => ({
                        ...s,
                        memory: (s.memory + 1) % info.older_count,
                      }))
                    }
                  >
                    Another memory
                  </button>
                )}
              </div>
              <button onClick={() => open(revisit)} aria-label={"Open " + revisit.title}>
                <strong>{revisit.title}</strong>
                {revisit.preview !== revisit.title && <span>{revisit.preview.slice(0, 230)}</span>}
              </button>
            </section>
          )}
          {(!info.total || recent.length > 0) && (
            <section>
              <div className="recentHeading">
                <h2>Recent</h2>
                <button onClick={library}>
                  All items <ArrowUpRight />
                </button>
              </div>
              {recent.map(row)}
              {!info.total && <p>Nothing here yet</p>}
            </section>
          )}
        </>
      )}
    </section>
  );
}
