import { memo, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  FileText,
  FileUp,
  Link2,
  Network,
  ScanText,
  Tags,
  Check,
  Unlink,
} from "lucide-react";
import { useRead } from "./browsing";
import { api, collection, Summary, message, relatedTo } from "./library";

export type Edge = { source_id: number; target_id: number };

export function useLinks(space: number, enabled: boolean, focus?: number) {
  const [edges, setEdges] = useState<Edge[]>([]);
  const [failure, setFailure] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) {
      setLoaded(false);
      return;
    }
    let active = true;
    setLoaded(false);
    setFailure("");
    const controller = new AbortController();
    api<Edge[]>(
      "/api/workspaces/" + space + "/links" + (focus ? "?focus=" + focus : ""),
      "GET",
      undefined,
      controller.signal,
    )
      .then((rows) => {
        if (active) {
          setEdges(rows);
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (active) setFailure(message(e));
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [enabled, space, attempt, focus]);

  async function change(source: number, target: number, add: boolean) {
    await api(collection(space) + "/" + source + "/links/" + target, add ? "PUT" : "DELETE");
    setEdges((current) => {
      const rest = current.filter((e) => e.source_id !== source || e.target_id !== target);
      return add ? [...rest, { source_id: source, target_id: target }] : rest;
    });
  }
  return {
    edges,
    loaded,
    failure,
    change,
    retry: () => setAttempt((n) => n + 1),
  };
}
export type Links = ReturnType<typeof useLinks>;

export function neighbors(item: Summary, items: Summary[], edges: Edge[]) {
  const to = new Set<number>(),
    from = new Set<number>();
  for (const edge of edges) {
    if (edge.source_id === item.id) to.add(edge.target_id);
    if (edge.target_id === item.id) from.add(edge.source_id);
  }
  const others = items.filter((n) => n.workspace_id === item.workspace_id && n.id !== item.id);
  return {
    outgoing: others.filter((n) => to.has(n.id)),
    incoming: others.filter((n) => from.has(n.id)),
    choices: others.filter((n) => !to.has(n.id)),
  };
}

function Status({ links }: { links: Links }) {
  return links.failure ? (
    <div role="alert">
      {links.failure}{" "}
      <button type="button" className="text" onClick={links.retry}>
        Retry links
      </button>
    </div>
  ) : (
    <small role="status">Loading links…</small>
  );
}

export const ItemLinks = memo(function ItemLinks({
  readOnly = false,
  links,
  focus,
  items,
  follow,
}: {
  readOnly?: boolean;
  links: Links;
  focus: Summary;
  items: Summary[];
  follow: (item: Summary) => void;
}) {
  const [selected, setSelected] = useState("");
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<Summary[]>([]);
  const [term, setTerm] = useState("");
  const { outgoing, incoming, choices } = useMemo(
    () => neighbors(focus, [...items, ...added], links.edges),
    [focus, items, added, links.edges],
  );
  const search = filter.trim();
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search), 220);
    return () => clearTimeout(timer);
  }, [search]);
  const matches = useRead<Summary[]>(
    term && term === search ? "/api/workspaces/" + focus.workspace_id + "/targets" : "",
    { focus: focus.id, term },
    0,
  );
  const available = search ? (matches.data ?? []) : choices;
  if (!links.loaded) return <Status links={links} />;
  async function change(target: number, add: boolean) {
    setBusy(true);
    setError("");
    try {
      const row = available.find((i) => i.id === target);
      await links.change(focus.id, target, add);
      if (add && row && !items.some((i) => i.id === target) && !added.some((i) => i.id === target))
        setAdded((current) => [...current, row]);
      setSelected("");
      setTerm("");
      setFilter("");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="itemLinks">
      <h3>Links · {outgoing.length}</h3>
      {outgoing.map((item) => (
        <div className="row" key={item.id}>
          <button type="button" className="text" onClick={() => follow(item)}>
            {item.title}
            <ArrowUpRight />
          </button>
          {!readOnly && (
            <button
              type="button"
              disabled={busy}
              className="icon danger"
              aria-label={"Remove link to " + item.title}
              onClick={() => change(item.id, false)}
            >
              <Unlink />
            </button>
          )}
        </div>
      ))}
      {!readOnly && (
        <>
          {" "}
          {choices.length > 0 ? (
            <div className="linkPicker">
              {(items.length > 80 || filter) && (
                <input
                  type="search"
                  aria-label="Filter link targets"
                  placeholder="Find title or #ID"
                  maxLength={220}
                  value={filter}
                  onChange={(e) => {
                    setFilter(e.target.value);
                    setSelected("");
                  }}
                />
              )}
              {matches.error && (
                <button type="button" className="text" onClick={matches.retry}>
                  Retry link search
                </button>
              )}
              <select
                aria-label="Link to item"
                value={selected}
                disabled={busy}
                onChange={(e) => setSelected(e.target.value)}
              >
                <option value="">
                  {search
                    ? term !== search || matches.pending
                      ? "Searching..."
                      : available.length
                        ? "Choose a match"
                        : "No matches"
                    : "Choose an item to link"}
                  …
                </option>
                {available.slice(0, 80).map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.title} · #{item.id}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="outline"
                disabled={busy || !selected}
                onClick={() => change(Number(selected), true)}
              >
                <Link2 />
                Link
              </button>
            </div>
          ) : (
            !outgoing.length && <small>Add another item to this workspace to link it.</small>
          )}
          {error && <p role="alert">{error}</p>}
          <small>Link changes save immediately.</small>
        </>
      )}
      <h3>Backlinks · {incoming.length}</h3>
      {incoming.map((item) => (
        <button key={item.id} className="text" type="button" onClick={() => follow(item)}>
          {item.title}
          <ArrowUpRight />
        </button>
      ))}
    </section>
  );
});

function Kind({ item }: { item: Summary }) {
  const Icon = item.filename ? FileUp : item.source_url ? Bookmark : FileText;
  return (
    <>
      <Icon />
      {item.filename ? "Document" : item.source_url ? "Bookmark" : "Note"}
    </>
  );
}

function Branch({
  items,
  incoming,
  visit,
}: {
  items: Summary[];
  incoming: boolean;
  visit: (item: Summary) => void;
}) {
  const label = incoming ? "Backlinks" : "Links to";
  return (
    <div className="branch">
      <h3>
        {label} · {items.length}
      </h3>
      {items.length === 0 && <small>{incoming ? "No incoming links" : "No outgoing links"}</small>}
      {items.map((item) => (
        <button
          key={item.id}
          className="mapNode"
          title={item.title}
          aria-label={"Focus on " + item.title}
          onClick={() => visit(item)}
        >
          <small>
            <Kind item={item} />
          </small>
          <strong>{item.title}</strong>
        </button>
      ))}
    </div>
  );
}

function Wires({ count, incoming }: { count: number; incoming: boolean }) {
  const height = Math.max(count, 1) * 88;
  return (
    <svg
      className="wires"
      aria-hidden="true"
      viewBox={"0 0 80 " + height}
      preserveAspectRatio="none"
      style={{ height }}
    >
      {Array.from({ length: count }, (_, i) => {
        const y = i * 88 + 44,
          start = incoming ? y : height / 2,
          end = incoming ? height / 2 : y;
        return (
          <g key={i}>
            <path d={"M0 " + start + " C40 " + start + " 40 " + end + " 78 " + end} />
            <path d={"M70 " + (end - 4) + " l8 4 -8 4"} />
          </g>
        );
      })}
    </svg>
  );
}

type Suggestions = {
  items: { id: number; excerpt: string }[];
  indexing: boolean;
};

function Discover({
  focus,
  items,
  links,
  edit,
  readOnly,
}: {
  focus: Summary;
  items: Summary[];
  links: Links;
  edit: (item: Summary) => void;
  readOnly: boolean;
}) {
  const [byTag, setByTag] = useState(false);
  const [matches, setMatches] = useState<Suggestions>();
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState<number>();
  const [savedId, setSavedId] = useState<number>();
  const [linkError, setLinkError] = useState("");
  const { incoming, outgoing } = neighbors(focus, items, links.edges);
  const saved = outgoing.find((item) => item.id === savedId)?.title;
  const linked = new Set([...incoming, ...outgoing].map((item) => item.id));
  const [shown, setShown] = useState(40);
  const related = useMemo(() => relatedTo(focus, items), [focus, items]);
  const available = new Map(
    items
      .filter((item) => item.id !== focus.id && !linked.has(item.id))
      .map((item) => [item.id, item]),
  );
  const path = collection(focus.workspace_id) + "/" + focus.id + "/suggestions";
  useEffect(() => {
    const controller = new AbortController();
    let polls = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const data = await api<Suggestions>(path, "GET", undefined, controller.signal);
        if (controller.signal.aborted) return;
        setMatches(data);
        if (data.indexing) {
          if (polls++ < 5) timer = setTimeout(load, 3000);
          else setFailure("This item is still waiting for the search index.");
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setMatches(undefined);
          setFailure(message(err));
        }
      }
    }
    setFailure("");
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, attempt, links.edges]);

  async function connect(item: Summary) {
    setLinkError("");
    setSavedId(undefined);
    setSaving(item.id);
    try {
      await links.change(focus.id, item.id, true);
      setSavedId(item.id);
    } catch (err) {
      setLinkError(message(err));
    } finally {
      setSaving(undefined);
    }
  }

  const candidates =
    matches?.items.flatMap((row) => {
      const item = available.get(row.id);
      return item ? [{ item, excerpt: row.excerpt }] : [];
    }) ?? [];
  return (
    <section className="discovery" aria-label="Suggested connections">
      <div className="discoverTools">
        <h2>Related items</h2>
        <div className="toggle">
          <button aria-pressed={!byTag} onClick={() => setByTag(false)}>
            <ScanText />
            By meaning
          </button>
          <button aria-pressed={byTag} onClick={() => setByTag(true)}>
            <Tags />
            Shared tags
          </button>
        </div>
      </div>
      {saved && (
        <p role="status" className="linkSuccess">
          <Check />
          Linked to {saved}
        </p>
      )}
      {linkError && <p role="alert">{linkError}</p>}
      {byTag ? (
        <div className="suggestions">
          {related.length ? (
            related.slice(0, shown).map(({ item, shared }) => (
              <button key={item.id} onClick={() => edit(item)}>
                {item.title}
                <ArrowRight />
                <small>{shared.map((t) => "#" + t).join("  ")}</small>
              </button>
            ))
          ) : (
            <p>No other items share these tags.</p>
          )}
        </div>
      ) : failure ? (
        <div role="alert">
          {failure}{" "}
          <button className="text" onClick={() => setAttempt((n) => n + 1)}>
            Retry suggestions
          </button>
        </div>
      ) : !matches ? (
        <p role="status">Finding related passages…</p>
      ) : matches.indexing ? (
        <p role="status">Waiting for this item to be indexed…</p>
      ) : candidates.length ? (
        <div className="matchRows">
          {candidates.map(({ item, excerpt }) => (
            <div className="matchRow" key={item.id}>
              <button
                className="matchPreview"
                aria-label={"Review " + item.title}
                onClick={() => edit(item)}
              >
                <span
                  className={item.filename ? "tile amber" : item.source_url ? "tile green" : "tile"}
                >
                  {item.filename ? <FileUp /> : item.source_url ? <Bookmark /> : <FileText />}
                </span>
                <span>
                  <strong>
                    {item.title}
                    <ArrowUpRight />
                  </strong>
                  <span className="preview">
                    {excerpt || item.source_url || "Similar title or tags"}
                  </span>
                </span>
              </button>
              {!readOnly && (
                <button
                  className="outline addLink"
                  disabled={saving !== undefined}
                  aria-label={"Link to " + item.title}
                  onClick={() => void connect(item)}
                >
                  <Link2 />
                  {saving === item.id ? "Linking…" : "Link"}
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p>No new matches by meaning. Try shared tags or choose another item.</p>
      )}
      {byTag && related.length > shown && (
        <button className="text" onClick={() => setShown((n) => n + 40)}>
          More related items
        </button>
      )}
    </section>
  );
}

function options(rows: Summary[], query: string, current?: Summary) {
  const term = query.trim().toLowerCase();
  const found = (
    term ? rows.filter((i) => (i.title + " #" + i.id).toLowerCase().includes(term)) : rows
  ).slice(0, 80);
  if (current && !found.includes(current)) found.unshift(current);
  return found;
}

export function Connections({
  start,
  readOnly = false,
  rows,
  all,
  edit,
  links,
  clear,
}: {
  readOnly?: boolean;
  start?: number;
  rows: Summary[];
  all: Summary[];
  edit: (item: Summary) => void;
  links: Links;
  clear: () => void;
}) {
  const [id, setId] = useState<number | undefined>(start);
  const [filter, setFilter] = useState("");
  const visible = all.filter((n) => n.workspace_id === rows[0].workspace_id);
  const connected = new Set(links.edges.flatMap((e) => [e.source_id, e.target_id]));
  const fallback = rows.find((n) => connected.has(n.id)) ?? rows[0];
  const focus = rows.find((item) => item.id === id) ?? fallback;
  const { incoming, outgoing } = neighbors(focus, visible, links.edges);
  function visit(item: Summary) {
    if (!rows.some((n) => n.id === item.id)) clear();
    setId(item.id);
  }
  if (!links.loaded)
    return (
      <section className="connections">
        <Status links={links} />
      </section>
    );
  return (
    <section className="connections">
      <div className="graphTools">
        {rows.length > 80 && (
          <input
            type="search"
            aria-label="Filter starting items"
            placeholder="Find title or #ID"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        )}
        <label>
          Start from
          <select value={focus.id} onChange={(e) => setId(Number(e.target.value))}>
            {options(rows, filter, focus).map((item) => (
              <option value={item.id} key={item.id}>
                {item.title} · #{item.id}
              </option>
            ))}
          </select>
        </label>
        {!readOnly && (
          <button className="outline" onClick={() => edit(focus)}>
            <Link2 />
            Manage links
          </button>
        )}
      </div>
      <div className="mapCanvas">
        <Branch items={incoming} incoming visit={visit} />
        <Wires count={incoming.length} incoming />
        <button
          className="mapNode mapFocus"
          title={focus.title}
          aria-label={"Open " + focus.title}
          onClick={() => edit(focus)}
        >
          <small>
            <Network />
            In focus
          </small>
          <strong>{focus.title}</strong>
          <span>
            Open item <ArrowUpRight />
          </span>
        </button>
        <Wires count={outgoing.length} incoming={false} />
        <Branch items={outgoing} incoming={false} visit={visit} />
      </div>
      <p className="graphHint">
        {incoming.length + outgoing.length
          ? "Choose a neighbor to follow the link. Open the center item to read it."
          : readOnly
            ? "This item has no links."
            : "Choose Manage links to connect this item to another one."}
      </p>
      <Discover
        key={focus.id + "-" + focus.updated_at}
        focus={focus}
        items={visible}
        edit={edit}
        links={links}
        readOnly={readOnly}
      />
    </section>
  );
}
