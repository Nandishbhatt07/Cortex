import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Search, X, Blend, BrainCircuit } from "lucide-react";
import { api, Item, message, View } from "./library";

export type Mode = "keyword" | "semantic" | "hybrid";
export type Hit = Item & {
  score: number;
  excerpt: string;
  matched_by?: "keyword" | "semantic" | "both";
};
const modes = [
  ["keyword", "Keyword", Search],
  ["semantic", "Semantic", BrainCircuit],
  ["hybrid", "Hybrid", Blend],
] as const;
type Page = { hits: Hit[]; has_more: boolean; indexing?: number };
type Result = { key: string; page?: Page; error?: string };

const limit = 12;

export function useSearch(
  space: number,
  q: string,
  view: View,
  tag: string,
  sort: string,
  mode: Mode,
) {
  const kind =
    view === "Documents"
      ? "document"
      : view === "Notes"
        ? "note"
        : view === "Bookmarks"
          ? "bookmark"
          : "all";
  const filters = JSON.stringify([space, q, kind, tag, sort, mode]);
  const [cursor, setCursor] = useState({ filters, offset: 0 });
  const offset = cursor.filters === filters ? cursor.offset : 0;
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const [result, setResult] = useState<Result>();
  const key = JSON.stringify([filters, offset, attempt]);

  useEffect(() => {
    if (cursor.filters !== filters) setCursor({ filters, offset: 0 });
  }, [filters, cursor.filters]);

  useEffect(() => {
    if (!q) {
      setResult(undefined);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const page = await api<Page>(
          "/api/workspaces/" + space + "/search",
          "POST",
          { q, mode, kind, tag: tag || null, sort, limit, offset },
          controller.signal,
        );
        if (!controller.signal.aborted) setResult({ key, page });
      } catch (err) {
        if (!controller.signal.aborted) setResult({ key, error: message(err) });
      }
    }, 240);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [space, q, kind, tag, sort, mode, offset, key]);

  const current = result?.key === key ? result : undefined;
  const indexing = current?.page?.indexing ?? 0;
  useEffect(() => {
    if (!indexing) return;
    const refresh = setTimeout(retry, 3000);
    return () => clearTimeout(refresh);
  }, [indexing, retry, key]);
  return {
    indexing,
    rows: current?.page?.hits ?? [],
    pending: Boolean(q && !current),
    error: current?.error,
    retry,
    hasMore: current?.page?.has_more ?? false,
    offset,
    move: (direction: number) =>
      setCursor({ filters, offset: Math.max(0, offset + direction * limit) }),
  };
}

export function SearchTools({
  mode,
  setMode,
  indexing,
  view,
  tag,
  tags,
  choose,
  clear,
}: {
  mode: Mode;
  setMode: (mode: Mode) => void;
  indexing: number;
  view: View;
  tag: string;
  tags: [string, number][];
  choose: (next: View, name: string) => void;
  clear: () => void;
}) {
  return (
    <div className="searchTools">
      <div className="modes" role="group" aria-label="Search mode">
        {modes.map(([id, label, Icon]) => (
          <button key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>
            <Icon />
            {label}
          </button>
        ))}
      </div>
      <div className="searchFilters">
        <select
          aria-label="Item type"
          value={view}
          onChange={(e) => choose(e.target.value as View, tag)}
        >
          <option value="Library">All items</option>
          <option>Notes</option>
          <option>Bookmarks</option>
          <option>Documents</option>
          <option>Connections</option>
        </select>
        <select
          aria-label="Filter by tag"
          value={tag}
          onChange={(e) => choose(view, e.target.value)}
        >
          <option value="">All tags</option>
          {tags.map(([name]) => (
            <option key={name} value={name}>
              #{name}
            </option>
          ))}
        </select>
        <button className="text" onClick={clear}>
          <X />
          Clear search
        </button>
      </div>
      <p>
        {mode === "keyword" ? (
          <>
            Try <code>"graph traversal"</code> for a phrase, <code>OR</code> for alternatives or{" "}
            <code>-trees</code> to exclude a term.
          </>
        ) : mode === "semantic" ? (
          "Find related ideas, even when the words differ. Try “finding a route through a labyrinth”."
        ) : (
          "Combines keyword and meaning matches. Use Keyword for strict phrases and exclusions."
        )}
      </p>
      {indexing > 0 && (
        <div className="indexStatus" role="status">
          Indexing {indexing} {indexing === 1 ? "item" : "items"} in this workspace. Results will
          refresh automatically.
        </div>
      )}
    </div>
  );
}

export function Pagination({ result }: { result: ReturnType<typeof useSearch> }) {
  if (!result.hasMore && !result.offset) return null;
  function move(direction: number) {
    result.move(direction);
    window.scrollTo(0, 0);
  }
  return (
    <div className="pagination">
      <button className="outline" disabled={!result.offset} onClick={() => move(-1)}>
        <ArrowLeft />
        Previous
      </button>
      <span>Page {1 + result.offset / limit}</span>
      <button className="outline" disabled={!result.hasMore} onClick={() => move(1)}>
        Next
        <ArrowRight />
      </button>
    </div>
  );
}
