import { useEffect, useMemo, useRef, useState } from "react";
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
import { api, collection, Item, message, Workspace, tagsOf } from "./library";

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

export function openTasks(items: Item[]) {
  return items.flatMap((item) => {
    if (item.filename || item.source_url) return [];
    return Array.from(item.body.matchAll(/^[ \t]*[-*] \[ \][ \t]+(\S[^\r\n]*)/gm), (match) => ({
      item,
      offset: match.index! + match[0].indexOf("[ ]") + 1,
      text: match[1].trim(),
    }));
  });
}

export function Pattern({
  items,
  now,
  allTasks,
  explore,
}: {
  items: Item[];
  now: Date;
  allTasks?: ReturnType<typeof openTasks>;
  explore: (text: string) => void;
}) {
  const start = calendarDay(now, -6);
  const end = calendarDay(now);
  const recent = items.filter((item) => {
    const day = calendarDay(new Date(item.updated_at));
    return day >= start && day <= end;
  });
  const [topic] = tagsOf(recent);
  const group = topic && topic[1] >= 2 ? recent.filter((i) => i.tags.includes(topic[0])) : recent;
  const groupIds = new Set(group.map((i) => i.id));
  const tasks = allTasks ? allTasks.filter((t) => groupIds.has(t.item.id)) : openTasks(group);
  if (group.length < 2 && !tasks.length) return null;
  const days = new Set(group.map((i) => calendarDay(new Date(i.updated_at)))).size;
  const tag = topic && topic[1] >= 2 ? " tagged #" + topic[0] : "";
  const names = (tasks.length ? Array.from(new Set(tasks.map((t) => t.item))) : group)
    .slice(0, 3)
    .map((i) => "“" + i.title + "”")
    .join(", ");
  const question = tasks.length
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
        {group.length} {group.length === 1 ? "entry" : "entries"}
        {tag} {group.length === 1 ? "was" : "were"} edited
        {days > 1 ? " across " + days + " days" : ""}.{" "}
        {tasks.length > 0 &&
          (tasks.length === 1
            ? "One task is still open."
            : tasks.length + " tasks are still open.")}
      </p>
      <button className="text" onClick={() => explore(question)}>
        {tasks.length ? "Review priorities" : "Explore this pattern"}
        <ArrowUpRight />
      </button>
    </section>
  );
}

type Props = {
  pin?: (item: Item) => React.ReactNode;
  insight?: (text: string) => void;
  storageKey?: string;
  active: boolean;
  items: Item[];
  space: Workspace;
  open: (item: Item) => void;
  graph: (item: Item) => void;
  saved: (item: Item) => void;
  library: () => void;
  schedule: (id: number, day: string | null) => void;
  dirty: (value: boolean) => void;
};

export function Today({
  pin,
  insight,
  storageKey,
  active,
  items,
  space,
  open,
  graph,
  saved,
  library,
  schedule,
  dirty,
}: Props) {
  const [now, setNow] = useState(() => new Date());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<number>();
  useEffect(() => {
    if (!last) return;
    const timer = setTimeout(() => setLast(undefined), 4000);
    return () => clearTimeout(timer);
  }, [last]);
  useEffect(() => {
    if (!active) return;
    const tick = () =>
      setNow((current) => {
        const next = new Date();
        return calendarDay(current) === calendarDay(next) ? current : next;
      });
    tick();
    const timer = setInterval(tick, 60000);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [active]);
  const day = calendarDay(now);
  const [past, setPast] = useState("");
  const selectedDay = active && past && past < day ? past : day;
  const browsing = selectedDay !== day;
  useEffect(() => {
    if (!active) setPast("");
  }, [active]);
  const entries = browsing
    ? items.filter((item) => calendarDay(new Date(item.updated_at)) === selectedDay)
    : [];
  const [memoryIndex, setMemoryIndex] = useState(0);
  const tasks = useMemo(() => openTasks(items), [items]);
  const [showAll, setShowAll] = useState(false);
  async function finishTask(item: Item, offset: number) {
    setError("");
    setBusy(true);
    try {
      const body = item.body.slice(0, offset) + "x" + item.body.slice(offset + 1);
      const title =
        item.title === item.body.split(/\r?\n/)[0] ? body.split(/\r?\n/)[0] : item.title;
      const row = await api<Item>(
        collection(space.id) + "/" + item.id,
        "PUT",
        { title, body, tags: item.tags, source_url: null },
        undefined,
        item.updated_at,
      );
      saved({ ...row, review_on: item.review_on });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const { pinned, recent, older, due, later } = useMemo(() => {
    const scheduled = items
      .filter((i) => i.review_on)
      .sort((a, b) => a.review_on!.localeCompare(b.review_on!));
    const due = scheduled.filter((i) => i.review_on! <= day);
    const free = items.filter((i) => !i.review_on && !i.pinned);
    return {
      pinned: items.filter((i) => i.pinned && (!i.review_on || i.review_on > day)),
      recent: free.slice(0, 5),
      older: free.slice(5).filter((i) => calendarDay(new Date(i.updated_at)) < day),
      due,
      later: scheduled.slice(due.length).filter((i) => !i.pinned),
    };
  }, [items, day]);
  const revisit = older.length
    ? older[(Math.floor(Date.parse(day) / 86400000) + memoryIndex) % older.length]
    : undefined;

  async function update(item: Item, value: string | null) {
    setBusy(true);
    setError("");
    try {
      await api(collection(space.id) + "/" + item.id + "/review", "PUT", { review_on: value });
      schedule(item.id, value);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  function row(item: Item) {
    const Icon = item.filename ? Files : item.source_url ? Bookmark : FileText;
    const date = new Date(item.updated_at);
    const time =
      calendarDay(date) === day
        ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
        : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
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
        <JournalDays
          today={day}
          selected={selectedDay}
          items={items}
          choose={(value) => setPast(value === day ? "" : value)}
        />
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
                  {item.body !== item.title && (
                    <span>
                      {item.body.startsWith(item.title + "\n")
                        ? item.body.slice(item.title.length + 1, 320)
                        : item.body.slice(0, 280)}
                    </span>
                  )}
                  {!!item.tags.length && (
                    <small>{item.tags.map((tag) => "#" + tag).join("   ")}</small>
                  )}
                </span>
              </button>
            </article>
          ))}
          {!entries.length && <p>No current items were last edited on this date.</p>}
          <button className="text" onClick={() => setPast("")}>
            Back to today
          </button>
        </section>
      )}
      {space.role !== "viewer" && (
        <div hidden={browsing}>
          <QuickNote
            storageKey={storageKey}
            items={items}
            space={space}
            suggest={active && !browsing && items.length > 0}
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
          {insight && <Pattern items={items} now={now} explore={insight} allTasks={tasks} />}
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
              {tasks.slice(0, showAll ? tasks.length : 5).map(({ item, offset, text }) => (
                <div key={item.id + "-" + offset}>
                  {space.role !== "viewer" && (
                    <input
                      type="checkbox"
                      checked={false}
                      disabled={busy}
                      aria-label={"Complete " + text}
                      onChange={() => void finishTask(item, offset)}
                    />
                  )}
                  <button onClick={() => open(item)}>{text}</button>
                </div>
              ))}
              {tasks.length > 5 && (
                <button className="text" onClick={() => setShowAll(!showAll)}>
                  {showAll ? "Show fewer" : "All " + tasks.length + " tasks"}
                </button>
              )}
            </section>
          )}
          {due.length > 0 && (
            <section>
              <h2>For review</h2>
              {due.map(row)}
            </section>
          )}
          {later.length > 0 && (
            <details className="later">
              <summary>Upcoming reviews · {later.length}</summary>
              {later.map(row)}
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
                {older.length > 1 && (
                  <button className="text" onClick={() => setMemoryIndex((i) => i + 1)}>
                    Another memory
                  </button>
                )}
              </div>
              <button onClick={() => open(revisit)} aria-label={"Open " + revisit.title}>
                <strong>{revisit.title}</strong>
                {revisit.body !== revisit.title && <span>{revisit.body.slice(0, 230)}</span>}
              </button>
            </section>
          )}
          {(!items.length || recent.length > 0) && (
            <section>
              <div className="recentHeading">
                <h2>Recent</h2>
                <button onClick={library}>
                  All items <ArrowUpRight />
                </button>
              </div>
              {recent.map(row)}
              {!items.length && <p>Nothing here yet</p>}
            </section>
          )}
        </>
      )}
    </section>
  );
}
