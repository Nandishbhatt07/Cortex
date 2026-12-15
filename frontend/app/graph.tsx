import { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  FileText,
  FileUp,
  Link2,
  Network,
  Sparkles,
  Tags,
  Check,
  Unlink,
} from "lucide-react";
import { api, collection, Item, message, relatedTo } from "./library";

export type Edge = { source_id: number; target_id: number };

export function useLinks(space: number, enabled: boolean) {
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
    api<Edge[]>("/api/workspaces/" + space + "/links")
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
    };
  }, [enabled, space, attempt]);

  async function change(source: number, target: number, add: boolean) {
    await api(collection(space) + "/" + source + "/links/" + target, add ? "PUT" : "DELETE");
    setEdges((current) => {
      const rest = current.filter((e) => e.source_id !== source || e.target_id !== target);
      return add ? [...rest, { source_id: source, target_id: target }] : rest;
    });
  }
  return { edges, loaded, failure, change, retry: () => setAttempt((n) => n + 1) };
}
export type Links = ReturnType<typeof useLinks>;

export function neighbors(item: Item, items: Item[], edges: Edge[]) {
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

export function ItemLinks({
  readOnly = false,
  links,
  focus,
  items,
  follow,
}: {
  readOnly?: boolean;
  links: Links;
  focus: Item;
  items: Item[];
  follow: (item: Item) => void;
}) {
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { outgoing, incoming, choices } = neighbors(focus, items, links.edges);
  if (!links.loaded) return <Status links={links} />;
  async function change(target: number, add: boolean) {
    setBusy(true);
    setError("");
    try {
      await links.change(focus.id, target, add);
      setSelected("");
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
              <select
                aria-label="Link to item"
                value={selected}
                disabled={busy}
                onChange={(e) => setSelected(e.target.value)}
              >
                <option value="">Choose an item to link…</option>
                {choices.map((item) => (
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
}

function Kind({ item }: { item: Item }) {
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
  items: Item[];
  incoming: boolean;
  visit: (item: Item) => void;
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

type Suggestions = { items: { id: number; excerpt: string }[]; indexing: boolean };

function Discover({
  focus,
  items,
  links,
  edit,
  readOnly,
}: {
  focus: Item;
  items: Item[];
  links: Links;
  edit: (item: Item) => void;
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
  const related = relatedTo(focus, items);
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

  async function connect(item: Item) {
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
            <Sparkles />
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
            related.map(({ item, shared }) => (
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
    </section>
  );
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
  rows: Item[];
  all: Item[];
  edit: (item: Item) => void;
  links: Links;
  clear: () => void;
}) {
  const [id, setId] = useState<number | undefined>(start);
  const visible = all.filter((n) => n.workspace_id === rows[0].workspace_id);
  const connected = new Set(links.edges.flatMap((e) => [e.source_id, e.target_id]));
  const fallback = rows.find((n) => connected.has(n.id)) ?? rows[0];
  const focus = rows.find((item) => item.id === id) ?? fallback;
  const { incoming, outgoing } = neighbors(focus, visible, links.edges);
  function visit(item: Item) {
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
        <label>
          Start from
          <select value={focus.id} onChange={(e) => setId(Number(e.target.value))}>
            {rows.map((item) => (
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
