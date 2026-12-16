import { useEffect, useState } from "react";
import { api, Item, message } from "./library";
import { calendarDay } from "./journal";

export type Cursor = { id: number; updated_at?: string; title?: string };
export type Preview = Omit<Item, "body"> & { preview: string };
export type Page = { items: Preview[]; next: Cursor | null; total: number };
export type Task = {
  note_id: number;
  line_no: number;
  label: string;
  updated_at: string;
};
export type Overview = {
  total: number;
  bookmarks: number;
  documents: number;
  pins: number;
  tags: [string, number][];
  activity: string[];
  task_count: number;
  due_count: number;
  later_count: number;
  older_count: number;
  tasks: Task[];
  pattern: {
    entries: number;
    days: number;
    pending: number;
    names: string[];
    tag: string | null;
  };
  items: (Preview & {
    shelf: "pinned" | "recent" | "later" | "due" | "revisit";
  })[];
};
export const firstShelves = { tasks: 0, due: 0, later: 0, memory: 0 };
export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export function useLocalDay() {
  const [day, setDay] = useState(() => calendarDay(new Date()));
  useEffect(() => {
    const tick = () => setDay(calendarDay(new Date()));
    const timer = setInterval(tick, 60000);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, []);
  return day;
}

// Keep the same view mounted during refresh so drafts and focus survive.
// A changed filter or page never borrows rows from a previous request.
export function useRead<T>(
  path: string,
  payload: object | undefined,
  revision: number,
  retain = false,
) {
  const [attempt, setAttempt] = useState(0);
  const body = JSON.stringify(payload);
  const key = JSON.stringify([path, body]);
  const request = JSON.stringify([key, revision, attempt]);
  const [state, setState] = useState<{
    key: string;
    request: string;
    data?: T;
    error?: string;
  }>();
  useEffect(() => {
    if (!path) {
      setState(undefined);
      return;
    }
    const controller = new AbortController();
    api<T>(path, body ? "POST" : "GET", body ? JSON.parse(body) : undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setState({ key, request, data });
      })
      .catch((err) => {
        if (!controller.signal.aborted)
          setState((old) => ({
            key,
            request,
            error: message(err),
            data: retain || old?.key === key ? old?.data : undefined,
          }));
      });
    return () => controller.abort();
  }, [path, body, key, request, retain]);
  return {
    data: retain || state?.key === key ? state?.data : undefined,
    error: state?.request === request ? state.error : undefined,
    pending: !!path && state?.request !== request,
    retry: () => setAttempt((n) => n + 1),
  };
}

export function usePages(path: string, filters: object, revision: number) {
  const key = JSON.stringify([path, filters]);
  const [trail, setTrail] = useState<{ key: string; cursors: Cursor[] }>({
    key,
    cursors: [],
  });
  const cursors = trail.key === key ? trail.cursors : [];
  const result = useRead<Page>(path, { ...filters, after: cursors.at(-1) }, revision);
  const next = result.data?.next;
  // A deletion or unpin may remove the only entry on this page.
  const emptied =
    !result.pending && !result.error && result.data?.items.length === 0 && cursors.length > 0;
  useEffect(() => {
    if (trail.key !== key || emptied) setTrail({ key, cursors: [] });
  }, [trail.key, key, emptied]);
  return {
    ...result,
    pending: result.pending || emptied,
    index: cursors.length,
    back: () => setTrail({ key, cursors: cursors.slice(0, -1) }),
    forward: () => next && setTrail({ key, cursors: [...cursors, next] }),
    reset: () => setTrail({ key, cursors: [] }),
  };
}
