import { useEffect, useState } from "react";
import { ArrowLeft, Download, FileUp, History, RotateCcw } from "lucide-react";
import { api, collection, Item, message } from "./library";
import { Modal } from "./shared";

type Job = {
  id: number;
  state: "queued" | "running" | "failed" | "ready";
  filename: string;
  note_id: number | null;
  error: string | null;
};

export function ImportDialog({
  space,
  target,
  close,
  open,
}: {
  space: number;
  target: Item | null;
  close: (pending?: number, ready?: Item) => void;
  open: (item: Item) => void;
}) {
  const path = "/api/workspaces/" + space + "/documents";
  const [jobs, setJobs] = useState<Job[]>([]);
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [watch, setWatch] = useState<number>();
  const [refresh, setRefresh] = useState(0);
  const [ready, setReady] = useState<Item>();

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      try {
        const recent = await api<Job[]>(path);
        if (!active) return;
        setJobs(recent);
        const latest = watch
          ? (recent.find((job) => job.id === watch) ?? (await api<Job>(path + "/" + watch)))
          : undefined;
        if (!active) return;
        if (latest?.state === "failed") {
          setWatch(undefined);
          setError(latest.error || "Import failed.");
          return;
        }
        if (latest?.state === "ready") {
          const loaded = await api<Item>(collection(space) + "/" + latest.note_id);
          if (active) {
            setReady(loaded);
            setWatch(undefined);
          }
          return;
        }
        if (latest || recent.some((j) => j.state === "running" || j.state === "queued"))
          timer = setTimeout(update, 1000);
      } catch (err) {
        if (active) {
          setError(message(err));
          setWatch(undefined);
        }
      }
    }
    void update();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [path, space, watch, refresh]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file || busy || watch) return;
    if (file.size === 0 || file.size > 5242880)
      return setError("Choose a nonempty file up to 5 MiB.");
    setBusy(true);
    setError("");
    setReady(undefined);
    try {
      const job = await api<Job>(path + (target ? "?replace=" + target.id : ""), "POST", file);
      setWatch(job.id);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function show(id: number) {
    setBusy(true);
    try {
      open(await api<Item>(collection(space) + "/" + id));
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={target ? "Upload a new version" : "Import document"}
      close={() => {
        if (!busy) close(watch, ready);
      }}
    >
      <form onSubmit={submit} className="importForm">
        {target && (
          <p>
            Replace the file and extracted text for <strong>{target.title}</strong>. Your previous
            version will remain available.
          </p>
        )}
        <label className="fileBox">
          <FileUp />
          <strong>{file?.name || "Choose a document"}</strong>
          <small>PDF with text, TXT or Markdown · up to 5 MiB</small>
          <input
            type="file"
            aria-label="Choose a document"
            accept=".pdf,.txt,.md"
            disabled={busy || !!watch}
            onChange={(e) => {
              setFile(e.target.files?.[0]);
              setError("");
              setReady(undefined);
            }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        {ready ? (
          <div className="row">
            <span role="status">Available in your library</span>
            <button className="primary" type="button" onClick={() => open(ready)}>
              Open document
            </button>
          </div>
        ) : (
          <button className="primary" disabled={!file || busy || !!watch}>
            {busy
              ? "Working…"
              : watch
                ? "Processing…"
                : target
                  ? "Upload version"
                  : "Import document"}
          </button>
        )}
        {watch && (
          <p role="status">
            You can close this window. Processing will continue in the background.
          </p>
        )}
      </form>
      <div className="row recentTitle">
        <h3>Recent imports</h3>
        <button
          className="text"
          onClick={() => {
            setError("");
            setRefresh((n) => n + 1);
          }}
          disabled={busy}
        >
          Refresh
        </button>
      </div>
      <div className="jobList">
        {!jobs.length && <p>No imports in this workspace yet.</p>}
        {jobs.map((j) => (
          <div key={j.id}>
            <div className="row">
              <strong>{j.filename}</strong>
              {j.state === "ready" && j.note_id ? (
                <button
                  className="text"
                  disabled={busy || !!watch}
                  onClick={() => show(j.note_id!)}
                >
                  Open item
                </button>
              ) : (
                <small>{j.state}</small>
              )}
            </div>
            {j.error && <small>{j.error}</small>}
          </div>
        ))}
      </div>
    </Modal>
  );
}

type Summary = Pick<Item, "id" | "updated_at" | "filename" | "title">;
type Snapshot = Summary & Pick<Item, "body" | "source_url" | "tags">;

export function VersionHistory({
  item,
  back,
  restored,
}: {
  item: Item;
  back: () => void;
  restored?: (item: Item) => void;
}) {
  const path = collection(item.workspace_id) + "/" + item.id;
  const [versions, setVersions] = useState<Summary[]>();
  const [selected, setSelected] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api<Summary[]>(path + "/versions")
      .then((v) => {
        if (active) setVersions(v);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [path]);

  async function choose(id: number, restore = false) {
    if (
      busy ||
      (restore && !confirm("Restore this version? Your current version will stay in history."))
    )
      return;
    setBusy(true);
    setError("");
    const url = path + "/versions/" + id;
    try {
      if (restore && restored) restored(await api<Item>(url + "/restore", "POST"));
      else setSelected(await api<Snapshot>(url));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Version history"
      close={() => {
        if (!busy) back();
      }}
    >
      <button
        className="text back"
        onClick={() => (selected ? setSelected(undefined) : back())}
        disabled={busy}
      >
        <ArrowLeft />
        {selected ? "All versions" : "Back to item"}
      </button>
      {error && <p role="alert">{error}</p>}
      {selected ? (
        <div className="snapshot">
          <small>{new Date(selected.updated_at).toLocaleString()}</small>
          <h2>{selected.title}</h2>
          {selected.filename && (
            <a className="source" href={path + "/file?version=" + selected.id} download>
              <Download />
              {selected.filename}
            </a>
          )}
          {selected.source_url && <p>{selected.source_url}</p>}
          <p>{selected.tags.map((t) => "#" + t).join("  ")}</p>
          <pre>{selected.body}</pre>
          {restored && (
            <button className="primary" disabled={busy} onClick={() => choose(selected.id, true)}>
              <RotateCcw />
              Restore version
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="row currentVersion">
            <strong>{item.title}</strong>
            <small>Current</small>
          </div>
          {!versions && !error && <p role="status">Loading versions…</p>}
          {versions?.length === 0 && (
            <p>Earlier versions will appear here after your first edit.</p>
          )}
          {versions?.map((v) => (
            <button key={v.id} className="version" disabled={busy} onClick={() => choose(v.id)}>
              <History />
              <span>
                {v.title}
                <small>
                  {v.filename && v.filename + " · "}
                  {new Date(v.updated_at).toLocaleString()}
                </small>
              </span>
            </button>
          ))}
        </>
      )}
    </Modal>
  );
}
