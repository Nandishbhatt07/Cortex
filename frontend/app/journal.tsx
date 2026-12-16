import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, CalendarDays, RotateCw } from "lucide-react";
import { api, Item, RequestError } from "./library";

export function calendarDay(date: Date, offset = 0) {
  const d = new Date(date);
  d.setDate(d.getDate() + offset);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}

function localDate(day: string) {
  return new Date(day + "T12:00:00");
}

export function JournalDays({
  today,
  selected,
  choose,
  items,
}: {
  today: string;
  selected: string;
  choose: (day: string) => void;
  items: Item[];
}) {
  const date = localDate(selected);
  const activity = useMemo(
    () => new Set(items.map((item) => calendarDay(new Date(item.updated_at)))),
    [items],
  );
  const start = calendarDay(date, -((date.getDay() + 6) % 7));
  function shift(offset: number) {
    const next = calendarDay(date, offset);
    choose(next > today ? today : next);
  }
  return (
    <>
      <div className="dayTitle">
        <div className="dayText">
          <p className="folio">
            {selected === today
              ? date.toLocaleDateString(undefined, { weekday: "long" })
              : "Past entry"}{" "}
            · Journal
          </p>
          <h1>
            {selected === today ? "Today" : date.toLocaleDateString(undefined, { weekday: "long" })}
          </h1>
          <div className="dateControls">
            {selected !== today && (
              <button className="backToday" onClick={() => choose(today)}>
                Today
              </button>
            )}
            <label className="dateJump">
              <CalendarDays />
              <time dateTime={selected}>
                {date.toLocaleDateString(undefined, {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              </time>
              <input
                type="date"
                aria-label="Go to date"
                value={selected}
                max={today}
                onChange={(e) => {
                  const next = e.currentTarget.value;
                  if (next && next <= today && e.currentTarget.validity.valid) choose(next);
                }}
              />
            </label>
          </div>
        </div>
      </div>
      <div className="weekLine" role="group" aria-label="Journal week">
        <button aria-label="Previous week" onClick={() => shift(-7)}>
          <ChevronLeft />
        </button>
        {Array.from({ length: 7 }, (_, i) => {
          const day = calendarDay(localDate(start), i);
          const d = localDate(day);
          const label = d.toLocaleDateString(undefined, {
            weekday: "long",
            day: "numeric",
            month: "long",
          });
          return (
            <button
              key={day}
              aria-label={label + (activity.has(day) ? ", activity" : "")}
              aria-pressed={day === selected}
              aria-current={day === today ? "date" : undefined}
              disabled={day > today}
              onClick={() => choose(day)}
              className={activity.has(day) ? "hasWriting" : ""}
            >
              <span>{d.toLocaleDateString(undefined, { weekday: "short" })}</span>
              <b>{d.getDate()}</b>
            </button>
          );
        })}
        <button
          aria-label="Next week"
          disabled={calendarDay(localDate(start), 7) > today}
          onClick={() => shift(7)}
        >
          <ChevronRight />
        </button>
      </div>
    </>
  );
}

export function Connection() {
  const [status, setStatus] = useState<"Checking" | "Connected" | "Unavailable" | "Offline">(
    "Checking",
  );
  const [check, setCheck] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function probe() {
      if (pending) return;
      pending = true;
      try {
        const result = await api<{ status: string }>(
          "/health/ready",
          "GET",
          undefined,
          controller.signal,
        );
        if (!controller.signal.aborted)
          setStatus(result.status === "ready" ? "Connected" : "Unavailable");
      } catch (err) {
        if (!controller.signal.aborted)
          setStatus(err instanceof RequestError && err.status === 503 ? "Unavailable" : "Offline");
      } finally {
        pending = false;
      }
    }
    void probe();
    const timer = window.setInterval(() => {
      if (!document.hidden) void probe();
    }, 30000);
    window.addEventListener("focus", probe);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", probe);
    };
  }, [check]);
  const failed = status === "Offline" || status === "Unavailable";
  return (
    <div className={"connection " + status.toLowerCase()} aria-live="polite">
      <span>
        {status === "Connected"
          ? "Server connected"
          : status === "Checking"
            ? "Checking server…"
            : status === "Offline"
              ? "Server offline"
              : "Server not ready"}
      </span>
      {failed && (
        <>
          <span>Keep this tab open until your note saves.</span>
          <button
            onClick={() => {
              setStatus("Checking");
              setCheck((x) => x + 1);
            }}
          >
            <RotateCw />
            Retry
          </button>
        </>
      )}
    </div>
  );
}

type Draft = { text: string; date: string; ids: number[]; request: string };
export const draftKey = (account: number, space: number) => "cortex:quick:" + account + ":" + space;
export function readDraft(key?: string): Draft | undefined {
  if (!key) return;
  try {
    const draft = JSON.parse(window.sessionStorage.getItem(key) || "null");
    if (
      draft &&
      typeof draft.text === "string" &&
      draft.text.length <= 100000 &&
      typeof draft.date === "string" &&
      typeof draft.request === "string" &&
      Array.isArray(draft.ids) &&
      draft.ids.length <= 10 &&
      draft.ids.every(Number.isSafeInteger)
    )
      return draft;
  } catch {
    /* Browser storage can be disabled. */
  }
}
export function writeDraft(key: string, draft?: Draft) {
  try {
    if (draft && draft.text.trim()) window.sessionStorage.setItem(key, JSON.stringify(draft));
    else window.sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
export function clearDrafts(account: number) {
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith("cortex:quick:" + account + ":")) window.sessionStorage.removeItem(key);
    }
  } catch {
    /* Access to storage is disabled. */
  }
}
