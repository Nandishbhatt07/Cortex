import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bookmark,
  CalendarDays,
  Check,
  ChevronDown,
  FileText,
  FileUp,
  Files,
  Hash,
  FolderClosed,
  UserPlus,
  LayoutGrid,
  Library,
  List,
  LogOut,
  Menu,
  Network,
  Pin,
  Plus,
  Search,
  MessageSquare,
  Users,
  X,
} from "lucide-react";
import {
  Account,
  RequestError,
  api,
  collection,
  filterItems,
  Item,
  message,
  Summary,
  View,
  Workspace,
  workspaceLabel,
} from "./library";
import { useSearch, SearchTools, Pagination, Mode, Hit } from "./search";
import { Overview, Preview, firstShelves, useLocalDay, usePages, useRead, zone } from "./browsing";
import { draftKey, clearDrafts } from "./journal";
import { Today } from "./today";
import { Ask } from "./ask";
import { ImportDialog } from "./documents";
import { Sharing } from "./sharing";
import { Connections, useLinks } from "./graph";
import { Editor } from "./editor";
import { Brand, Loading, Modal, AccountFields } from "./shared";

import { Recovery } from "./recovery";
import { Conversation } from "./conversation";
import { MessagesSquare, KeyRound } from "lucide-react";

const views = [
  ["Library", Library],
  ["Notes", FileText],
  ["Documents", Files],
  ["Bookmarks", Bookmark],
  ["Connections", Network],
] as const;
type Props = {
  connection?: React.ReactNode;
  user: Account;
  initialSpaces: Workspace[];
  onExit: () => void;
};

export function Dashboard({ user: initialUser, initialSpaces, onExit, connection }: Props) {
  const [user, setUser] = useState(initialUser);
  const [recovery, setRecovery] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const [spaces, setSpaces] = useState(initialSpaces);
  const draft = useRef(false);
  function canLeave() {
    return (
      !draft.current ||
      confirm(
        space.role === "owner"
          ? "Switch workspaces? Drafts are kept in this tab when browser storage is available."
          : "Discard your unsaved quick note?",
      )
    );
  }
  const [space, setSpace] = useState(initialSpaces[0]);
  const [sharing, setSharing] = useState(false);
  const [modal, setModal] = useState(false);
  const [sidebar, setSidebar] = useState<HTMLDivElement | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (space.role === "owner") return;
    let active = true,
      checking = false;
    async function refresh() {
      if (checking) return;
      checking = true;
      try {
        const available = await api<Workspace[]>("/api/workspaces");
        if (!active) return;
        const current = available.find((w) => w.id === space.id);
        if (!current || current.role !== space.role) {
          setSharing(false);
          setSpaces(available);
          setSpace(current ?? available[0]);
          setError(
            current
              ? "Your role changed to " + current.role + "."
              : "You no longer have access to that workspace.",
          );
        }
      } catch (e) {
        if (active && e instanceof RequestError && e.status === 401) onExit();
      } finally {
        checking = false;
      }
    }
    const timer = setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [space.id, space.role, onExit]);

  async function signOut() {
    if (draft.current && !confirm("Sign out and clear unsaved drafts in this tab?")) return;
    if (user.demo && !confirm("Sign out and end access to this sample library?")) return;
    setPending(true);
    try {
      await api("/api/auth/logout", "POST");
      clearDrafts(user.id);
      onExit();
    } catch (e) {
      setPending(false);
      setError(message(e));
    }
  }

  return (
    <div
      className={"shell" + (drawer ? " expanded" : "")}
      onKeyDown={(e) => {
        if (e.key === "Escape") setDrawer(false);
      }}
    >
      {drawer && (
        <button className="shade" aria-label="Close sidebar" onClick={() => setDrawer(false)} />
      )}
      <aside>
        <Brand onInk />
        <div className="workspaceRow">
          <div className="workspace">
            <FolderClosed />
            <span title={workspaceLabel(space)}>{space.name}</span>
            <ChevronDown />
            <select
              aria-label="Workspace"
              value={space.id}
              onChange={(e) => {
                if (e.target.value === "new") setModal(true);
                else {
                  setError("");
                  if (!canLeave()) return;
                  setSpace(spaces.find((w) => w.id === Number(e.target.value))!);
                }
                setDrawer(false);
              }}
            >
              {spaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {workspaceLabel(w)}
                </option>
              ))}
              <option value="new">＋ New workspace</option>
            </select>
          </div>
          <button
            className="icon addWorkspace"
            title="New workspace"
            aria-label="New workspace"
            onClick={() => {
              setModal(true);
              setDrawer(false);
            }}
          >
            <Plus />
          </button>
        </div>
        {space.role !== "owner" && (
          <small className="sharedRole">
            {space.role} · {space.owner}
          </small>
        )}
        <div id="navigation" ref={setSidebar} />
        <button
          className="space-add shareButton"
          onClick={() => {
            setSharing(true);
            setDrawer(false);
          }}
        >
          <Users />
          Sharing &amp; invitations
        </button>
        {user.demo && (
          <button
            className="space-add keep"
            onClick={() => {
              setDrawer(false);
              setKeeping(true);
            }}
          >
            <UserPlus />
            Keep this library
          </button>
        )}
        {!user.demo && (
          <button
            className="space-add"
            onClick={() => {
              setDrawer(false);
              setRecovery(true);
            }}
          >
            <KeyRound />
            Account recovery
          </button>
        )}
        <div className="profile">
          <b>{user.demo ? "S" : user.username[0].toUpperCase()}</b>
          <div>
            <strong>{user.demo ? "Sample user" : user.username}</strong>
            <small>{user.demo ? "24-hour session" : "Local account"}</small>
          </div>
          <button
            className="icon"
            title="Sign out"
            aria-label="Sign out"
            disabled={pending}
            onClick={signOut}
          >
            <LogOut />
          </button>
        </div>
      </aside>
      <main>
        {error && <p role="alert">{error}</p>}
        <LibraryView
          connection={connection}
          storageKey={space.role === "owner" ? draftKey(user.id, space.id) : undefined}
          draft={draft}
          sidebar={sidebar}
          key={space.id + "-" + space.role}
          space={space}
          showMenu={() => setDrawer(true)}
          hideMenu={() => setDrawer(false)}
        />
      </main>
      {recovery && <Recovery close={() => setRecovery(false)} />}
      {keeping && (
        <KeepLibrary
          close={() => setKeeping(false)}
          done={(account) => {
            setUser(account);
            const rename = (w: Workspace) =>
              w.role === "owner" ? { ...w, owner: account.username } : w;
            setSpaces(spaces.map(rename));
            setSpace(rename(space));
            setKeeping(false);
          }}
        />
      )}
      {sharing && (
        <Sharing
          user={user}
          space={space}
          close={() => setSharing(false)}
          joined={(available, id) => {
            setSpaces(available);
            if (canLeave()) setSpace(available.find((w) => w.id === id) ?? available[0]);
            setSharing(false);
            setError("");
          }}
        />
      )}
      {modal && (
        <CreateWorkspace
          close={() => setModal(false)}
          done={(w) => {
            setSpaces([...spaces, w]);
            if (canLeave()) setSpace(w);
            setModal(false);
          }}
        />
      )}
    </div>
  );
}

function KeepLibrary({ close, done }: { close: () => void; done: (user: Account) => void }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      done(
        await api<Account>(
          "/api/auth/keep",
          "POST",
          Object.fromEntries(new FormData(e.currentTarget)),
        ),
      );
    } catch (err) {
      setPending(false);
      setError(message(err));
    }
  }
  return (
    <Modal title="Keep this library" close={() => !pending && close()}>
      <form onSubmit={submit}>
        <p>
          Create a local login to keep all of your workspaces, including the sample items, after
          this session ends.
        </p>
        <AccountFields register />
        {error && <p role="alert">{error}</p>}
        <footer>
          <button className="primary" disabled={pending}>
            {pending ? "Saving…" : "Create local account"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function CreateWorkspace({ close, done }: { close: () => void; done: (w: Workspace) => void }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = new FormData(e.currentTarget).get("name");
    setPending(true);
    try {
      done(await api<Workspace>("/api/workspaces", "POST", { name }));
    } catch (err) {
      setError(message(err));
      setPending(false);
    }
  }
  return (
    <Modal title="New workspace" close={() => !pending && close()}>
      <form onSubmit={submit}>
        <label>
          Name
          <input name="name" required maxLength={60} placeholder="Reading list" />
        </label>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button className="primary" disabled={pending}>
            <Check />
            Create workspace
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function LibraryView({
  storageKey,
  connection,
  draft,
  space,
  sidebar,
  showMenu,
  hideMenu,
}: {
  space: Workspace;
  draft: { current: boolean };
  storageKey?: string;
  connection?: React.ReactNode;
  sidebar: HTMLDivElement | null;
  showMenu: () => void;
  hideMenu: () => void;
}) {
  useEffect(
    () => () => {
      draft.current = false;
    },
    [draft],
  );
  const [pinsOnly, setPinsOnly] = useState(false);
  const [pinBusy, setPinBusy] = useState<number>();

  const [home, setHome] = useState(true);
  const [graphStart, setGraphStart] = useState<number>();
  const [chat, setChat] = useState<string>();
  const [asking, setAsking] = useState(false);
  const readOnly = space.role === "viewer";

  const [reload, setReload] = useState(0);
  const [view, setView] = useState<View>("Library");
  const [tag, setTag] = useState("");
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState("date");
  const [searchOrder, setSearchOrder] = useState("relevance");
  const [mode, setMode] = useState<Mode>("keyword");
  const term = query.trim();
  const results = useSearch(space.id, term, view, tag, searchOrder, mode);
  const refreshSearch = results.retry;
  const [compact, setCompact] = useState(true);
  const [editor, setEditor] = useState<Item | null | undefined>();
  const focus = view === "Connections" ? undefined : editor?.id;
  const graph = useLinks(space.id, view === "Connections" || !!editor, focus);
  const [target, setTarget] = useState<Item | null | undefined>();
  const [background, setBackground] = useState<number>();
  const [notice, setNotice] = useState("");
  const search = useRef<HTMLInputElement>(null);

  const today = home && !term && !tag && view === "Library";
  const root = "/api/workspaces/" + space.id;
  const day = useLocalDay();
  const [shelves, setShelves] = useState(firstShelves);
  const [past, setPast] = useState("");
  const selected = today && past && past < day ? past : day;
  const overview = useRead<Overview>(
    root + "/overview",
    { today: day, zone: zone(), selected, ...shelves },
    reload,
    true,
  );
  const info = overview.data;
  const loading = !info && overview.pending;
  const error = overview.error;
  const kind =
    view === "Notes"
      ? "note"
      : view === "Documents"
        ? "document"
        : view === "Bookmarks"
          ? "bookmark"
          : "all";
  const pages = usePages(
    !today && !term && view !== "Connections" ? root + "/browse" : "",
    {
      kind,
      tag: tag || null,
      sort: order,
      pinned: pinsOnly,
      limit: 40,
    },
    reload,
  );
  const catalog = useRead<Summary[]>(
    view === "Connections" ? root + "/catalog" : focus ? root + "/catalog?focus=" + focus : "",
    undefined,
    reload,
  );
  const items = catalog.data ?? [];
  const details = useRef<AbortController | null>(null);
  function cancelOpen() {
    details.current?.abort();
    details.current = null;
  }
  useEffect(() => cancelOpen, []);
  async function open(item: Pick<Item, "id">) {
    cancelOpen();
    const controller = new AbortController();
    details.current = controller;
    try {
      const full = await api<Item>(
        collection(space.id) + "/" + item.id,
        "GET",
        undefined,
        controller.signal,
      );
      if (!controller.signal.aborted) setEditor(full);
    } catch (e) {
      if (!controller.signal.aborted) setNotice(message(e));
    }
  }

  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]") || e.isComposing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      }
      if (e.key === "Escape" && e.target === search.current) {
        setQuery("");
        search.current?.blur();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  useEffect(() => {
    if (!background) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const job = await api<{
          state: string;
          error: string;
          note_id: number;
        }>("/api/workspaces/" + space.id + "/documents/" + background);
        if (!active) return;
        if (job.state === "ready") {
          const doc = await api<Item>(collection(space.id) + "/" + job.note_id);
          if (active) {
            setReload((n) => n + 1);
            refreshSearch();
            setNotice("Document ready · " + doc.title);
            setBackground(undefined);
          }
        } else if (job.state === "failed") {
          setNotice(job.error);
          setBackground(undefined);
        } else timer = setTimeout(check, 1500);
      } catch (err) {
        if (active) {
          setNotice(message(err));
          setBackground(undefined);
        }
      }
    }
    void check();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [background, space.id, refreshSearch]);
  const documents = info?.documents ?? 0,
    links = info?.bookmarks ?? 0,
    tags = info?.tags ?? [],
    total = info?.total ?? 0;
  const [tagFilter, setTagFilter] = useState("");
  const visibleTags = useMemo(
    () => tags.filter(([t]) => t.includes(tagFilter.trim().toLowerCase())).slice(0, 50),
    [tags, tagFilter],
  );
  const graphRows = useMemo(() => {
    if (view !== "Connections") return [];
    const rows = filterItems(items, view, tag);
    if (order === "alpha") rows.sort((a, b) => a.title.localeCompare(b.title));
    return rows;
  }, [items, view, tag, order]);
  const visible = term ? results.rows : (pages.data?.items ?? []);
  const filtered = view === "Connections" && !term ? graphRows : visible;
  const current = term ? results : view === "Connections" ? catalog : pages;
  const count = term || view === "Connections" ? filtered.length : (pages.data?.total ?? 0);

  async function togglePin(item: Summary) {
    if (pinBusy !== undefined) return;
    setPinBusy(item.id);
    const pinned = !item.pinned;
    try {
      await api(collection(space.id) + "/" + item.id + "/pin", "PUT", {
        pinned,
      });
      setReload((n) => n + 1);
      refreshSearch();
    } catch (e) {
      setNotice(message(e));
    } finally {
      setPinBusy(undefined);
    }
  }

  function pinButton(item: Summary) {
    const pinned = !!item.pinned;
    return (
      <button
        className="icon pin"
        aria-pressed={pinned}
        title={pinned ? "Unpin from Today" : "Pin to Today · only you"}
        aria-label={(pinned ? "Unpin " : "Pin ") + item.title}
        disabled={pinBusy !== undefined || overview.pending || pages.pending}
        onClick={() => void togglePin(item)}
      >
        <Pin />
      </button>
    );
  }

  const filteredView = tag || term;
  function addQuick() {
    setReload((n) => n + 1);
    refreshSearch();
  }
  function select(next: View, name = "", reset = false) {
    cancelOpen();
    setPast("");
    setHome(false);
    setPinsOnly(false);
    pages.reset();
    setView(next);
    setTag(name);
    if (reset) setQuery("");
    hideMenu();
  }
  function explore(item?: Summary) {
    setGraphStart(item?.id);
    select("Connections", "", true);
    window.scrollTo(0, 0);
  }
  return (
    <>
      {sidebar &&
        createPortal(
          <>
            <nav aria-label="Library views">
              <button
                aria-pressed={today}
                onClick={() => {
                  select("Library", "", true);
                  setHome(true);
                  window.scrollTo(0, 0);
                }}
              >
                <CalendarDays />
                Today
              </button>
              <button
                onClick={() => {
                  hideMenu();
                  setChat("");
                }}
              >
                <MessagesSquare />
                Conversations
              </button>
              <button
                aria-pressed={pinsOnly}
                onClick={() => {
                  select("Library", "", true);
                  setPinsOnly(true);
                  window.scrollTo(0, 0);
                }}
              >
                <Pin />
                Pinned<small>{info?.pins ?? 0}</small>
              </button>
              {views.map(([name, Icon]) => (
                <button
                  aria-pressed={!today && !pinsOnly && view === name}
                  key={name}
                  onClick={() => (name === "Connections" ? explore() : select(name))}
                >
                  <Icon />
                  {name}
                  {name !== "Connections" && (
                    <small>
                      {name === "Library"
                        ? total
                        : name === "Bookmarks"
                          ? links
                          : name === "Documents"
                            ? documents
                            : total - links - documents}
                    </small>
                  )}
                </button>
              ))}
            </nav>
            <h3>Tags</h3>
            <nav aria-label="Tags">
              {tags.length > 50 && (
                <input
                  type="search"
                  aria-label="Find a tag"
                  placeholder="Find a tag"
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                />
              )}
              {visibleTags.map(([name, count]) => (
                <button
                  key={name}
                  aria-pressed={tag === name}
                  onClick={() => select(view, name === tag ? "" : name)}
                >
                  <Hash />
                  <span>{name}</span>
                  <small>{count}</small>
                </button>
              ))}
              {!tags.length && !loading && (
                <small>Tags appear here when you add them to an item.</small>
              )}
            </nav>
          </>,
          sidebar,
        )}
      <header>
        <button className="icon mobile" aria-label="Open sidebar" onClick={showMenu}>
          <Menu />
        </button>
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label="Search library"
            ref={search}
            placeholder="Search"
            maxLength={256}
            value={query}
            onChange={(e) => {
              if (!term) setSearchOrder("relevance");
              cancelOpen();
              setPast("");
              setPinsOnly(false);
              pages.reset();
              setQuery(e.target.value);
            }}
          />
          <kbd>Ctrl K</kbd>
        </label>
        <button
          className="askButton"
          title="Ask Cortex"
          aria-label="Ask Cortex"
          onClick={() => setAsking(true)}
        >
          <MessageSquare />
          <span>
            Ask<span> Cortex</span>
          </span>
        </button>
        {readOnly ? (
          <span className="viewerLabel">View only</span>
        ) : (
          <>
            <button
              className="outline importButton"
              aria-label="Import document"
              title="Import document"
              disabled={loading || !!error || !!background}
              onClick={() => {
                setNotice("");
                setTarget(null);
              }}
            >
              <FileUp />
              <span>Import</span>
            </button>
            <button
              className="primary"
              aria-label="Add item"
              disabled={loading || !!error}
              onClick={() => {
                cancelOpen();
                setEditor(null);
              }}
            >
              <Plus />
              <span>Add item</span>
            </button>
          </>
        )}
      </header>
      {connection}
      {chat !== undefined && (
        <Conversation space={space} initial={chat} close={() => setChat(undefined)} />
      )}
      {asking && (
        <Ask
          chat={(text) => {
            setAsking(false);
            setChat(text);
          }}
          space={space}
          close={() => setAsking(false)}
          saved={(item) => {
            addQuick();
            setAsking(false);
            select("Library", "", true);
            setHome(true);
          }}
        />
      )}
      {(notice || background) && (
        <div className="notice" role="status">
          {background ? "Processing document…" : notice}
          {!background && (
            <button className="icon" aria-label="Dismiss" onClick={() => setNotice("")}>
              <X />
            </button>
          )}
        </div>
      )}
      {loading ? (
        <Loading label="Loading workspace" />
      ) : !info ? (
        <div className="center">
          <p role="alert">{error}</p>
          <button className="outline" onClick={() => setReload(reload + 1)}>
            Retry
          </button>
        </div>
      ) : (
        <section className="content">
          {error && (
            <p role="alert">
              {error}{" "}
              <button className="text" onClick={overview.retry}>
                Refresh journal
              </button>
            </p>
          )}
          <Today
            pin={pinButton}
            insight={setChat}
            storageKey={storageKey}
            active={today}
            info={info}
            day={day}
            selectedDay={selected}
            choose={setPast}
            shelves={shelves}
            setShelves={setShelves}
            refreshing={overview.pending}
            revision={reload}
            space={space}
            open={open}
            graph={explore}
            dirty={(value) => {
              draft.current = value;
            }}
            library={() => select("Library", "", true)}
            saved={addQuick}
            schedule={addQuick}
          />
          {!today && (
            <>
              {term && (
                <SearchTools
                  mode={mode}
                  setMode={(next) => {
                    setMode(next);
                    setSearchOrder("relevance");
                  }}
                  indexing={results.indexing}
                  view={view}
                  tag={tag}
                  tags={tags}
                  choose={select}
                  clear={() => select("Library", "", true)}
                />
              )}
              <div className={"heading" + (view === "Connections" && !term ? " graphHeading" : "")}>
                <h2>
                  {term
                    ? "Search results"
                    : pinsOnly
                      ? "Pinned for you"
                      : view === "Connections"
                        ? "Knowledge graph"
                        : view === "Library"
                          ? "All items"
                          : view}
                </h2>
                {!term && tag && (
                  <button
                    className="chip"
                    onClick={() => {
                      pages.reset();
                      setTag("");
                    }}
                  >
                    #{tag}
                    <X />
                  </button>
                )}
                {!current.pending && !current.error && (
                  <small role="status">
                    {term && (results.hasMore || results.offset > 0) && filtered.length
                      ? results.offset + 1 + "–" + (results.offset + filtered.length)
                      : count}
                  </small>
                )}
                <div className="actions">
                  <select
                    value={term ? searchOrder : order}
                    aria-label="Sort items"
                    onChange={(e) => {
                      pages.reset();
                      (term ? setSearchOrder : setOrder)(e.target.value);
                    }}
                  >
                    {term && <option value="relevance">Relevance</option>}
                    <option value="date">Recently updated</option>
                    <option value="alpha">Title A–Z</option>
                  </select>
                  {view !== "Connections" && (
                    <div className="toggle">
                      <button
                        className="icon"
                        aria-label="Grid view"
                        aria-pressed={!compact}
                        onClick={() => setCompact(false)}
                      >
                        <LayoutGrid />
                      </button>
                      <button
                        className="icon"
                        aria-label="List view"
                        aria-pressed={compact}
                        onClick={() => setCompact(true)}
                      >
                        <List />
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {current.pending ? (
                <Loading label={term ? "Searching" : "Loading items"} />
              ) : current.error ? (
                <div className="empty">
                  <p role="alert">{current.error}</p>
                  <button className="outline" onClick={current.retry}>
                    {term ? "Retry search" : "Retry"}
                  </button>
                </div>
              ) : filtered.length === 0 ? (
                <div className="empty">
                  <Library />
                  <h2>
                    {results.indexing
                      ? "Waiting for the search index"
                      : pinsOnly
                        ? "No pins yet"
                        : filteredView
                          ? "No matching items"
                          : "Nothing here yet"}
                  </h2>
                  {pinsOnly ? (
                    <>
                      <p>Use the pin beside a title to keep it on Today. Only you see your pins.</p>
                      <button className="text" onClick={() => select("Library", "", true)}>
                        Browse library
                      </button>
                    </>
                  ) : filteredView ? (
                    <button className="text" onClick={() => select("Library", "", true)}>
                      Clear filters
                    </button>
                  ) : readOnly ? (
                    <p>This workspace is read-only.</p>
                  ) : view === "Documents" ? (
                    <button
                      className="text"
                      disabled={!!background}
                      onClick={() => setTarget(null)}
                    >
                      <FileUp />
                      Import your first document
                    </button>
                  ) : (
                    <button
                      className="text"
                      onClick={() => {
                        cancelOpen();
                        setEditor(null);
                      }}
                    >
                      <Plus />
                      Add {view === "Bookmarks" ? "a bookmark" : "your first item"}
                    </button>
                  )}
                </div>
              ) : view === "Connections" ? (
                <Connections
                  start={graphStart}
                  readOnly={readOnly}
                  links={graph}
                  clear={() => select("Connections", "", true)}
                  rows={filtered}
                  all={items}
                  edit={open}
                />
              ) : (
                <div className={compact ? "entries rows" : "entries grid"}>
                  {compact && (
                    <div className="columnNames" aria-hidden="true">
                      <span>Name</span>
                      <span>Tags</span>
                      <span>Updated</span>
                    </div>
                  )}
                  {visible.map((item) => (
                    <Entry
                      key={item.id}
                      item={item}
                      open={() => open(item)}
                      explore={() => explore(item)}
                      pin={pinButton(item)}
                      pick={(name) => select(view, name)}
                      match={mode === "hybrid" && term ? (item as Hit).matched_by : undefined}
                      excerpt={
                        "excerpt" in item && typeof item.excerpt === "string"
                          ? item.excerpt
                          : undefined
                      }
                    />
                  ))}
                </div>
              )}
              {!term &&
                view !== "Connections" &&
                !current.error &&
                !current.pending &&
                (pages.index > 0 || !!pages.data?.next) && (
                  <div className="pagination">
                    <button
                      className="outline"
                      disabled={!pages.index}
                      onClick={() => {
                        pages.back();
                        window.scrollTo(0, 0);
                      }}
                    >
                      Previous
                    </button>
                    <span aria-live="polite">
                      Page {pages.index + 1} · {count} items
                    </span>
                    <button
                      className="outline"
                      disabled={!pages.data?.next}
                      onClick={() => {
                        pages.forward();
                        window.scrollTo(0, 0);
                      }}
                    >
                      Next
                    </button>
                  </div>
                )}
              {term && !results.pending && !results.error && <Pagination result={results} />}
            </>
          )}
        </section>
      )}
      {target !== undefined && (
        <ImportDialog
          space={space.id}
          target={target}
          close={(pending, ready) => {
            setTarget(undefined);
            if (pending) setBackground(pending);
            if (ready) {
              addQuick();
              select("Documents", "", true);
            }
          }}
          open={(doc) => {
            setReload((n) => n + 1);
            setTarget(undefined);
            select("Documents", "", true);
            setEditor(doc);
          }}
        />
      )}
      {editor !== undefined && (
        <Editor
          readOnly={readOnly}
          key={editor?.id ?? "new"}
          links={
            catalog.error
              ? {
                  ...graph,
                  failure: catalog.error,
                  loaded: false,
                  retry: catalog.retry,
                }
              : catalog.pending
                ? { ...graph, loaded: false }
                : graph
          }
          item={editor}
          items={items}
          space={space.id}
          initialTag={tag}
          bookmark={view === "Bookmarks"}
          close={() => {
            cancelOpen();
            setEditor(undefined);
          }}
          follow={open}
          replace={
            background
              ? undefined
              : (item) => {
                  setTarget(item);
                  setEditor(undefined);
                }
          }
          commit={() => {
            cancelOpen();
            setEditor(undefined);
            addQuick();
          }}
        />
      )}
    </>
  );
}

function Entry({
  pin,
  item,
  explore,
  open,
  pick,
  excerpt,
  match,
}: {
  pin: React.ReactNode;
  match?: Hit["matched_by"];
  explore: () => void;
  item: Preview | Item;
  excerpt?: string;
  open: () => void;
  pick: (tag: string) => void;
}) {
  const link = item.source_url;
  const kind = item.filename
    ? item.filename.split(".").pop()?.toUpperCase()
    : link
      ? "Bookmark"
      : "Note";
  const when = new Date(item.updated_at);
  return (
    <article>
      <button className="openEntry" onClick={open} aria-label={"Open " + item.title}>
        <span className="format" title={kind}>
          {item.filename ? (
            <>
              <Files />
              <b>{kind?.slice(0, 4)}</b>
            </>
          ) : link ? (
            <Bookmark />
          ) : (
            <FileText />
          )}
        </span>
        <span className="summary">
          <strong>{item.title}</strong>
          <span className="summaryLine">
            {match && (
              <span className={"matchType " + match}>
                {match === "both"
                  ? "Keyword + meaning"
                  : match === "semantic"
                    ? "Meaning match"
                    : "Keyword match"}
              </span>
            )}
            {excerpt ||
              (link
                ? new URL(link).hostname
                : "preview" in item
                  ? item.preview
                  : item.body.slice(0, 360)) ||
              "Empty note"}
          </span>
        </span>
      </button>
      <div className="entryTags">
        {item.tags.slice(0, 2).map((t) => (
          <button key={t} title={"Filter by " + t} onClick={() => pick(t)}>
            {t}
          </button>
        ))}
        {item.tags.length > 2 && (
          <small title={item.tags.slice(2).join(", ")}>+{item.tags.length - 2}</small>
        )}
      </div>
      <time dateTime={item.updated_at} title={when.toLocaleString()}>
        {when.toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          year: when.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
        })}
      </time>
      <div className="entryTools">
        {pin}
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="icon"
            title={"Open " + new URL(link).hostname}
          >
            <ArrowUpRight />
          </a>
        )}
        <button
          className="icon"
          title="View connections"
          aria-label={"Connections for " + item.title}
          onClick={explore}
        >
          <Network />
        </button>
      </div>
    </article>
  );
}
