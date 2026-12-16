import { useEffect, useMemo, useState } from "react";
import {
  Maximize2,
  Minimize2,
  ArrowUpRight,
  Check,
  Link2,
  Trash2,
  History,
  Download,
  FileUp,
} from "lucide-react";
import { api, collection, Item, Summary, message, relatedTo } from "./library";
import { VersionHistory } from "./documents";
import { ItemLinks, Links } from "./graph";
import { Modal, WordCount } from "./shared";

type Props = {
  readOnly?: boolean;
  links?: Links;
  space: number;
  items: Summary[];
  item: Item | null;
  initialTag: string;
  bookmark: boolean;
  close: () => void;
  follow: (item: Summary) => void;
  replace?: (item: Item) => void;
  commit: (saved: Item | null) => void;
};

export function Editor({
  readOnly = false,
  links,
  space,
  items,
  item,
  initialTag,
  bookmark,
  close,
  follow,
  commit,
  replace,
}: Props) {
  const original = {
    title: item?.title ?? "",
    body: item?.body ?? "",
    link: item?.source_url ?? "",
    tags: item?.tags.join(", ") ?? initialTag,
  };
  const [draft, setDraft] = useState(original);
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [focus, setFocus] = useState(false);
  const dirty =
    draft.title !== original.title ||
    draft.body !== original.body ||
    draft.link !== original.link ||
    draft.tags !== original.tags;
  const related = useMemo(() => (item ? relatedTo(item, items).slice(0, 4) : []), [item, items]);
  const requiredLink = bookmark && !item;
  const path = collection(space) + (item ? "/" + item.id : "");
  const discard = () => !busy && (!dirty || confirm("Discard unsaved changes?"));

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function field(key: keyof typeof draft) {
    return {
      value: draft[key],
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setDraft({ ...draft, [key]: e.target.value });
        setError("");
      },
    };
  }

  async function save(remove = false) {
    if (busy) return;
    const tags = draft.tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    if (remove) {
      if (
        !item ||
        !confirm("Permanently delete this item, its links, history and any attached files?")
      )
        return;
    } else {
      if (!draft.title.trim()) return setError("Enter a title.");
      if (requiredLink && !draft.link.trim()) {
        setFocus(false);
        return setError("Enter a URL for this bookmark.");
      }
      if (tags.length > 12 || tags.some((t) => t.length > 32)) {
        setFocus(false);
        return setError("Use up to 12 tags of 32 characters each.");
      }
    }
    setError("");
    setBusy(true);
    try {
      if (remove) {
        await api(path, "DELETE", undefined, undefined, item?.updated_at);
        commit(null);
      } else {
        const data = {
          title: draft.title,
          body: draft.body,
          source_url: draft.link.trim() || null,
          tags,
        };
        const result = await api<Item>(
          path,
          item ? "PUT" : "POST",
          data,
          undefined,
          item?.updated_at,
        );
        commit(result);
      }
    } catch (err) {
      setFocus(false);
      const reason = message(err);
      setError(
        reason === "Check the source_url field."
          ? "Use an HTTP or HTTPS link without an embedded username or password."
          : reason,
      );
      setBusy(false);
    }
  }

  if (history && item)
    return (
      <VersionHistory
        item={item}
        back={() => setHistory(false)}
        restored={readOnly ? undefined : commit}
      />
    );
  if (readOnly && item)
    return (
      <Modal title="View item" close={close}>
        <section className="reader">
          <h2>{item.title}</h2>
          {item.filename && (
            <a className="source" href={path + "/file"} download>
              <Download />
              {item.filename}
            </a>
          )}
          {item.source_url && (
            <a className="source" href={item.source_url} target="_blank" rel="noopener noreferrer">
              <Link2 />
              {item.source_url}
            </a>
          )}
          <div>{item.tags.map((tag) => "#" + tag).join("  ")}</div>
          <p>{item.body}</p>
          <button className="text historyButton" onClick={() => setHistory(true)}>
            <History />
            Version history
          </button>
          {links && <ItemLinks readOnly links={links} focus={item} items={items} follow={follow} />}
        </section>
      </Modal>
    );
  return (
    <Modal
      title={
        item?.filename
          ? "Edit document"
          : item
            ? "Edit item"
            : requiredLink
              ? "Add bookmark"
              : "Add item"
      }
      close={() => (focus ? setFocus(false) : discard() && close())}
    >
      <form
        className={focus ? "writing focused" : "writing"}
        onInvalidCapture={() => setFocus(false)}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            if (!busy) e.currentTarget.requestSubmit();
          }
        }}
      >
        <fieldset disabled={busy}>
          <div className="writerTools">
            <WordCount text={draft.body} />
            <button
              type="button"
              className="text"
              aria-pressed={focus}
              onClick={(e) => {
                const area = e.currentTarget.form?.querySelector("textarea");
                setFocus(!focus);
                area?.focus();
              }}
            >
              {focus ? <Minimize2 /> : <Maximize2 />}
              {focus ? "Exit focus" : "Focus"}
            </button>
          </div>
          <label className="titleField">
            Title
            <input
              required
              maxLength={200}
              placeholder="Give this idea a name"
              {...field("title")}
            />
          </label>
          {item?.filename ? (
            <section className="fileActions">
              <a href={path + "/file"} download className="source">
                <Download />
                {item.filename}
              </a>
              <button
                type="button"
                className="text"
                disabled={!replace}
                onClick={() => {
                  if (discard()) replace?.(item);
                }}
              >
                <FileUp />
                Upload new version
              </button>
            </section>
          ) : (
            <label>
              Source URL{" "}
              <small>{requiredLink ? "Required" : "Optional · saves as a bookmark"}</small>
              <input
                type="url"
                required={requiredLink && !focus}
                placeholder="https://"
                maxLength={2083}
                {...field("link")}
              />
            </label>
          )}
          {item?.source_url && item.source_url === draft.link && (
            <a className="source" href={item.source_url} target="_blank" rel="noopener noreferrer">
              <Link2 />
              Open {new URL(item.source_url).hostname}
              <ArrowUpRight />
            </a>
          )}
          <label>
            {item?.filename ? "Extracted text" : "Notes"}
            <textarea
              placeholder="What do you want to remember?"
              maxLength={100000}
              rows={5}
              {...field("body")}
            />
          </label>
          <label className="tagField">
            Tags <small>Separate with commas</small>
            <input placeholder="research, graphs" {...field("tags")} />
          </label>
          {item && (
            <button
              type="button"
              className="text historyButton"
              disabled={dirty}
              title={dirty ? "Save your changes to view history" : "Version history"}
              onClick={() => setHistory(true)}
            >
              <History />
              Version history
            </button>
          )}
          {item && links && (
            <ItemLinks
              links={links}
              focus={item}
              items={items}
              follow={(other) => discard() && follow(other)}
            />
          )}
          {related.length > 0 && (
            <section className="related">
              <h3>Related by shared tags</h3>
              {related.map(({ item: other }) => (
                <button
                  type="button"
                  className="text"
                  key={other.id}
                  onClick={() => discard() && follow(other)}
                >
                  {other.title}
                  <ArrowUpRight />
                </button>
              ))}
            </section>
          )}
          {error && <p role="alert">{error}</p>}
          <footer>
            {item && (
              <button
                type="button"
                className="icon danger"
                aria-label="Delete item"
                onClick={() => save(true)}
              >
                <Trash2 />
              </button>
            )}
            <small>{busy ? "Working…" : dirty ? "Unsaved changes" : ""}</small>
            <button className="primary">
              <Check />
              Save item
            </button>
          </footer>
        </fieldset>
      </form>
    </Modal>
  );
}
