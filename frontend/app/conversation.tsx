import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Plus, Trash2 } from "lucide-react";
import { Workspace, api, message } from "./library";
import { Modal } from "./shared";

type Mode = "notes" | "general";
type Thread = { id: number; mode: Mode; title: string };
type Turn = {
  id: number;
  question: string;
  answer: string | null;
  created_at: string;
  sources: { number: number; title: string; quote: string }[];
};
const label = { notes: "My notes", general: "General" };

// Keep output as React text, including any HTML-like content from a note.
function Answer({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part, i) => {
        if (i % 2 === 0) return part;
        return part.startsWith("**") ? (
          <strong key={i}>{part.slice(2, -2)}</strong>
        ) : (
          <code key={i}>{part.slice(1, -1)}</code>
        );
      })}
    </>
  );
}

export function Conversation({
  space,
  initial = "",
  close,
}: {
  space: Workspace;
  initial?: string;
  close: () => void;
}) {
  const base = "/api/workspaces/" + space.id + "/chats";
  const [filter, setFilter] = useState("");
  const [threads, setThreads] = useState<Thread[]>([]);
  const [id, setId] = useState(0);
  const [mode, setMode] = useState<Mode>("notes");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState(initial);
  const [busy, setBusy] = useState("Opening conversations…");
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    controller.current = ctrl;
    api<Thread[]>(base, "GET", undefined, ctrl.signal)
      .then((list) => {
        if (!ctrl.signal.aborted) setThreads(list);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(message(e));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setBusy("");
      });
    return () => ctrl.abort();
  }, [base]);
  useEffect(() => {
    const panel = scroll.current;
    if (panel) panel.scrollTop = panel.scrollHeight;
  }, [turns, pending]);

  const matches = useMemo(() => {
    const term = filter.trim().toLocaleLowerCase();
    return term ? threads.filter((t) => t.title.toLocaleLowerCase().includes(term)) : threads;
  }, [filter, threads]);
  const selected = threads.find((t) => t.id === id);
  const choices = selected && !matches.includes(selected) ? [selected, ...matches] : matches;

  async function open(next?: Thread) {
    if (busy || (question.trim() && !confirm("Discard this unsent message?"))) return;
    setError("");
    setBusy("Opening conversation…");
    try {
      const rows = next
        ? await api<Turn[]>(base + "/" + next.id, "GET", undefined, controller.current?.signal)
        : [];
      setTurns(rows);
      setFilter("");
      setId(next?.id ?? 0);
      setMode(next?.mode ?? mode);
      setQuestion("");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }
  async function remove() {
    if (!id || busy || !confirm("Delete this entire conversation and any unsent message?")) return;
    setBusy("Deleting…");
    setError("");
    try {
      await api(base + "/" + id, "DELETE", undefined, controller.current?.signal);
      setFilter("");
      setThreads(threads.filter((t) => t.id !== id));
      setTurns([]);
      setId(0);
      setQuestion("");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }
  async function send() {
    const text = question.trim();
    if (!text || busy) return;
    setError("");
    setPending(text);
    setBusy(mode === "notes" ? "Checking your notes…" : "Thinking locally…");
    try {
      const { thread, turn } = await api<{ thread: number; turn: Turn }>(
        base,
        "POST",
        { question: text, mode, thread: id || undefined, after: turns.at(-1)?.id },
        controller.current?.signal,
      );
      setThreads([
        threads.find((t) => t.id === thread) ?? { id: thread, mode, title: text.slice(0, 90) },
        ...threads.filter((t) => t.id !== thread),
      ]);
      setFilter("");
      setId(thread);
      setTurns([...turns, turn]);
      setQuestion("");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
      setPending("");
    }
  }
  return (
    <Modal
      title="Conversations"
      close={() => {
        if (
          pending
            ? confirm("Close while Cortex is answering? Your reply may still be saved.")
            : !question.trim() || confirm("Discard this unsent message?")
        )
          close();
      }}
    >
      <div className="conversation">
        {threads.length > 4 && (
          <input
            type="search"
            className="threadFilter"
            placeholder="Filter conversations by title"
            aria-label="Filter conversations"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        )}
        <div className="threadBar">
          <select
            aria-label="Conversation history"
            value={id}
            disabled={!!busy}
            onChange={(e) => void open(threads.find((t) => t.id === Number(e.target.value)))}
          >
            <option value={0}>New conversation</option>
            {choices.map((t) => (
              <option key={t.id} value={t.id}>
                {label[t.mode]} · {t.title}
              </option>
            ))}
          </select>
          <button disabled={!!busy} onClick={() => void open()}>
            <Plus />
            New chat
          </button>
          {id !== 0 && (
            <button
              className="icon"
              aria-label="Delete conversation"
              disabled={!!busy}
              onClick={remove}
            >
              <Trash2 />
            </button>
          )}
        </div>
        {filter.trim() && !matches.length && <small role="status">No matching titles</small>}
        <div className="chatPages" ref={scroll} role="log" aria-label="Messages">
          {!turns.length && !pending && (
            <div className="chatIntro">
              <img alt="" src="/static/mark.svg?v=fold" width="52" height="52" />
              <h2>{mode === "notes" ? "What’s on your mind?" : "What would you like to learn?"}</h2>
              <div>
                {(["notes", "general"] as const).map((m) => (
                  <button
                    key={m}
                    aria-pressed={mode === m}
                    disabled={!!busy}
                    onClick={() => setMode(m)}
                  >
                    {label[m]}
                  </button>
                ))}
              </div>
              <p>
                {mode === "notes"
                  ? "Compare ideas and decisions in " +
                    space.name +
                    " with quotes from your library."
                  : "Ask the local model anything. It can make mistakes and has no access to your notes or the live web."}
              </p>
            </div>
          )}
          {turns.map((t) => (
            <article key={t.id}>
              <h3>
                You <time>{new Date(t.created_at).toLocaleString()}</time>
              </h3>
              <p>{t.question}</p>
              <h3>Cortex · {label[mode]}</h3>
              <p>
                {t.answer ? (
                  <Answer text={t.answer} />
                ) : (
                  "A source changed or was deleted. Ask again to check the latest version."
                )}
              </p>
              {t.sources.map((s) => (
                <details key={s.number}>
                  <summary>
                    [{s.number}] {s.title}
                  </summary>
                  <blockquote>{s.quote}</blockquote>
                </details>
              ))}
            </article>
          ))}
          {pending && (
            <article>
              <h3>You</h3>
              <p>{pending}</p>
            </article>
          )}
          {busy && <p role="status">{busy}</p>}
        </div>
        {error && <p role="alert">{error}</p>}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            aria-label="Message"
            value={pending ? "" : question}
            readOnly={!!pending}
            rows={2}
            maxLength={1800}
            placeholder={
              id
                ? "Ask a follow-up…"
                : mode === "notes"
                  ? "Ask about your memories…"
                  : "Ask a general question…"
            }
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void send();
              }
            }}
          />
          <button
            className="primary"
            aria-label="Send message"
            disabled={!!busy || !question.trim()}
          >
            <ArrowUp />
          </button>
        </form>
        <small>
          {label[mode]} · Private history in {space.name}. Replies use selected turns from this
          chat.
        </small>
      </div>
    </Modal>
  );
}
