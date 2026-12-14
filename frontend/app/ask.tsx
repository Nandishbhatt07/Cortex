import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  FileText,
  LoaderCircle,
  LockKeyhole,
  Sparkles,
} from "lucide-react";
import { api, collection, message, RequestError, Workspace } from "./library";
import { Modal } from "./shared";

type Citation = { note_id: number; title: string; at: string; fingerprint: string; quote: string };
type Result = { indexing: number } & (
  | { status: "answered"; answer: string; citation: Citation }
  | { status: "insufficient"; answer: null; citation: null }
);
type Evidence = {
  title: string;
  body: string;
  filename: string | null;
  updated_at: string;
  archived: boolean;
};

const samples = [
  "How many questions should I collect for the retrieval experiment?",
  "Which search methods should I compare in a maze?",
  "How do I start building a knowledge map?",
];

function Highlight({
  text,
  match,
  focus = false,
}: {
  text: string;
  match: string;
  focus?: boolean;
}) {
  const mark = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focus) mark.current?.scrollIntoView?.({ block: "center" });
  }, [focus]);
  const start = text.indexOf(match);
  if (start < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, start)}
      <mark ref={mark}>{match}</mark>
      {text.slice(start + match.length)}
    </>
  );
}

export function Ask({
  space,
  demo,
  close,
}: {
  space: Workspace;
  demo: boolean;
  close: () => void;
}) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<Result>();
  const [source, setSource] = useState<Evidence>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function run(prompt: string, cite?: Citation) {
    const value = prompt.trim();
    if (!value || busy) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setError("");
    setBusy(cite ? "Opening source…" : "Checking your workspace…");
    try {
      if (cite) {
        const params = new URLSearchParams({ at: cite.at, fingerprint: cite.fingerprint });
        const row = await api<Evidence>(
          collection(space.id) + "/" + cite.note_id + "/evidence?" + params,
          "GET",
          undefined,
          signal,
        );
        if (!signal.aborted) setSource(row);
      } else {
        setQuestion(value);
        setResult(undefined);
        const row = await api<Result>(
          "/api/workspaces/" + space.id + "/ask",
          "POST",
          { question: value },
          signal,
        );
        if (!signal.aborted) setResult(row);
      }
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof RequestError && [401, 403, 404].includes(err.status)) setResult(undefined);
      setError(message(err));
    } finally {
      if (!signal.aborted) setBusy("");
    }
  }

  if (source && result?.citation) {
    return (
      <Modal title="Source version" close={close}>
        <section className="askPanel">
          <button className="text" onClick={() => setSource(undefined)}>
            <ArrowLeft /> Back to answer
          </button>
          <div>
            <h2>{source.title}</h2>
            <small>
              {source.archived ? "Archived version" : "Current version"} ·{" "}
              {new Date(source.updated_at).toLocaleString()}
            </small>
            {source.filename && <p>{source.filename}</p>}
          </div>
          <div className="sourceBody" tabIndex={0}>
            <Highlight text={source.body} match={result.citation.quote} focus />
          </div>
        </section>
      </Modal>
    );
  }

  return (
    <Modal title="Ask Cortex" close={close}>
      <section className="askPanel">
        <div className="askScope">
          <LockKeyhole /> {space.name} · Local answers
        </div>
        <form
          className="askForm"
          onSubmit={(e) => {
            e.preventDefault();
            void run(question);
          }}
        >
          <textarea
            rows={1}
            enterKeyHint="send"
            aria-label="Question"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void run(question);
              }
            }}
            maxLength={256}
            placeholder="Ask a question about this workspace"
            value={question}
            disabled={!!busy}
            onChange={(e) => {
              setQuestion(e.target.value);
              setResult(undefined);
              setError("");
            }}
          />
          <button
            className="primary"
            aria-label="Ask question"
            disabled={!!busy || !question.trim()}
          >
            <ArrowUp />
          </button>
        </form>
        {busy && (
          <div className="askStatus" role="status">
            <LoaderCircle className="spin" />
            {busy}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {!busy &&
          !error &&
          !result &&
          (demo ? (
            <div className="askSamples">
              <h3>Try a question</h3>
              {samples.map((q) => (
                <button key={q} onClick={() => void run(q)}>
                  {q}
                  <ChevronRight />
                </button>
              ))}
            </div>
          ) : (
            <p>
              Ask for a specific detail in your notes, bookmarks or documents. Each answer includes
              the passage it came from.
            </p>
          ))}
        {result?.status === "answered" && (
          <div className="askAnswer" aria-live="polite">
            <h3>
              <Sparkles /> Answer
            </h3>
            <strong>{result.answer}</strong>
            <blockquote>
              <Highlight text={result.citation.quote} match={result.answer} />
            </blockquote>
            <button
              className="askSource"
              onClick={() => void run(question, result.citation)}
              disabled={!!busy}
            >
              <FileText />
              <span>
                {result.citation.title}
                <small>Open source · {new Date(result.citation.at).toLocaleDateString()}</small>
              </span>
              <ChevronRight />
            </button>
          </div>
        )}
        {result?.status === "insufficient" && !result.indexing && (
          <div role="status">
            <strong>I couldn’t find enough evidence.</strong>
            <p>Try a more specific question or search the library for related passages.</p>
          </div>
        )}
        {!!result?.indexing && (
          <p role="status">Some items are still being indexed. Ask again in a moment.</p>
        )}
      </section>
    </Modal>
  );
}
