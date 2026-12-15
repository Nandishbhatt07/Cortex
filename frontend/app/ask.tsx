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
type Finding = { answer: string; citation: Citation };
type Section = { question: string; findings: Finding[] };
type Result = { indexing: number; status: "answered" | "insufficient"; sections: Section[] };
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
const pair = samples[2] + " " + samples[0];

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

function AnswerSections({
  sections,
  open,
  busy,
}: {
  sections: Section[];
  open: (citation: Citation) => void;
  busy: boolean;
}) {
  const citations = sections.flatMap((section) => section.findings.map((f) => f.citation));
  const ids = Array.from(new Set(citations.map((c) => c.note_id)));
  const paired = sections.length > 1;
  return (
    <div className="askAnswer" aria-live="polite">
      <h3>
        <Sparkles />
        {paired ? "Two questions" : "Answer"} · {ids.length}{" "}
        {ids.length === 1 ? "source" : "sources"}
      </h3>
      {sections.map(({ question, findings }, index) => {
        const groups = new Map<string, Citation[]>();
        for (const { answer, citation } of findings) {
          const group = groups.get(answer);
          if (group) group.push(citation);
          else groups.set(answer, [citation]);
        }
        return (
          <section key={index} className="askSection">
            {paired && <h4>{question}</h4>}
            {!findings.length && <p>I couldn’t find enough evidence for this question.</p>}
            {groups.size > 1 && (
              <p className="compareNotice">
                The wording differs across sources. Compare the passages below.
              </p>
            )}
            {Array.from(groups, ([answer, sources]) => (
              <div key={answer} className="askFinding">
                <strong>{answer}</strong>
                {sources.map((cite) => (
                  <div className="askEvidence" key={cite.note_id}>
                    <blockquote>
                      <Highlight text={cite.quote} match={answer} />
                    </blockquote>
                    <button className="askSource" onClick={() => open(cite)} disabled={busy}>
                      {ids.length > 1 ? <b>{ids.indexOf(cite.note_id) + 1}</b> : <FileText />}
                      <span>
                        {cite.title}
                        <small>Open source · {new Date(cite.at).toLocaleDateString()}</small>
                      </span>
                      <ChevronRight />
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </section>
        );
      })}
    </div>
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
  const [source, setSource] = useState<Evidence & { quote: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function run(prompt: string, cite?: Citation) {
    const value = prompt.trim();
    if (!value || busy) return;
    if (!cite && value.split(/(?<=\?)\s+/).length > 2) {
      setError("Ask up to two questions at a time.");
      return;
    }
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
        if (!signal.aborted) setSource({ ...row, quote: cite.quote });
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

  if (source) {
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
            <Highlight text={source.body} match={source.quote} focus />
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
              <h3>Try two questions together</h3>
              <button className="askPair" onClick={() => void run(pair)}>
                {pair}
                <ChevronRight />
              </button>
              <h3>Ask one question</h3>
              {samples.map((q) => (
                <button key={q} onClick={() => void run(q)}>
                  {q}
                  <ChevronRight />
                </button>
              ))}
            </div>
          ) : (
            <p>
              Ask one or two questions about your notes, bookmarks or documents. Separate them with
              a question mark and a space. Each answer links to its source.
            </p>
          ))}
        {result?.status === "answered" && (
          <AnswerSections
            sections={result.sections}
            busy={!!busy}
            open={(cite) => void run(question, cite)}
          />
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
