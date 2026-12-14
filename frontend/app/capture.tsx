import { useState } from "react";
import { Account, Workspace, workspaceLabel, api, message } from "./library";
import { Brand } from "./shared";

export type Draft = { title: string; url: string };
export function readCapture(hash: string): Draft | null {
  if (!hash.startsWith("#capture?")) return null;
  const params = new URLSearchParams(hash.slice("#capture?".length));
  const raw = params.get("url") ?? "";
  try {
    const url = new URL(raw);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.href.length > 2083
    )
      return null;
    return {
      title: Array.from(params.get("title")?.trim() || url.hostname)
        .slice(0, 200)
        .join(""),
      url: url.href,
    };
  } catch {
    return null;
  }
}

type Saved = { id: number; title: string; created: boolean };
export function CaptureReview({
  draft,
  spaces,
  user,
  done,
}: {
  draft: Draft;
  spaces: Workspace[];
  user: Account;
  done: (space?: number) => void;
}) {
  const writable = spaces.filter((w) => w.role !== "viewer");
  const [space, setSpace] = useState(writable[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<Saved>();
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const tags = String(data.get("tags"))
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      setSaved(
        await api<Saved>("/api/workspaces/" + space.id + "/captures", "POST", {
          ...Object.fromEntries(data),
          tags,
        }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="center">
      <section className="capture">
        <Brand />
        {saved ? (
          <>
            <h1>{saved.created ? "Bookmark saved" : "Already saved"}</h1>
            <p>
              <strong>{saved.title}</strong> is in {workspaceLabel(space)}.{" "}
              {!saved.created && "Your existing bookmark is unchanged."}
            </p>
            <button className="primary" onClick={() => done(space.id)}>
              Open workspace
            </button>
          </>
        ) : (
          <>
            <h1>Review bookmark</h1>
            <p>
              Saving as {user.demo ? "Demo user" : user.username}. Check the URL for private
              information before saving.
            </p>
            <form onSubmit={submit}>
              <fieldset disabled={busy}>
                <label>
                  Workspace
                  <select
                    value={space.id}
                    onChange={(e) =>
                      setSpace(writable.find((s) => s.id === Number(e.target.value))!)
                    }
                  >
                    {writable.map((s) => (
                      <option key={s.id} value={s.id}>
                        {workspaceLabel(s)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Title
                  <input name="title" required maxLength={200} defaultValue={draft.title} />
                </label>
                <label>
                  Source URL
                  <textarea
                    rows={2}
                    name="source_url"
                    required
                    maxLength={2083}
                    defaultValue={draft.url}
                  />
                </label>
                <label>
                  Notes
                  <textarea
                    name="body"
                    rows={3}
                    maxLength={100000}
                    placeholder="Why keep this page?"
                  />
                </label>
                <label>
                  Tags
                  <input name="tags" placeholder="research, graphs" />
                </label>
                {error && <p role="alert">{error}</p>}
                <footer>
                  <button type="button" className="text" onClick={() => done()}>
                    Cancel
                  </button>
                  <button className="primary">{busy ? "Saving…" : "Save bookmark"}</button>
                </footer>
              </fieldset>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
