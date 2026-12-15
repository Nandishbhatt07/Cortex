import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  FileText,
  LoaderCircle,
  LockKeyhole,
} from "lucide-react";
import { QuickNote } from "./today";
import {
  api,
  collection,
  message,
  RequestError,
  Workspace,
  Item,
} from "./library";
import { Modal } from "./shared";

type Citation = {
  note_id: number;
  title: string;
  at: string;
  fingerprint: string;
  quote: string;
  workspace_id?: number;
  workspace?: string;
  number?: number;
};
type Reflection = {
  question: string;
  answer: string;
  indexing: number;
  memories: Citation[];
  sources: number[];
};
type Finding = { answer: string; citation: Citation };
type Section = {
  question: string;
  findings: Finding[];
  passages?: Citation[];
  recurring?: string[];
};
type Result = {
  reflection?: Reflection;
  indexing: number;
  status: "answered" | "insufficient" | "gathered";
  sections: Section[];
};

function reflectionResult(row: Reflection): Result {
  const passages = row.memories.filter((memory) =>
    row.sources.includes(memory.number!),
  );
  return {
    reflection: row,
    status: passages.length ? "gathered" : "insufficient",
    indexing: row.indexing,
    sections: [{ question: row.question, findings: [], passages }],
  };
}
type Evidence = {
  title: string;
  body: string;
  filename: string | null;
  updated_at: string;
  archived: boolean;
};

const contextLifetime = 5 * 60 * 1000;

function sourcesOf(result?: Result) {
  const sources = new Map<number, string>();
  for (const section of result?.sections ?? []) {
    for (const citation of section.passages ?? [])
      sources.set(citation.note_id, citation.title);
    for (const { citation } of section.findings)
      sources.set(citation.note_id, citation.title);
  }
  return sources;
}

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
  gathered,
  open,
  busy,
}: {
  sections: Section[];
  gathered: boolean;
  open: (citation: Citation) => void;
  busy: boolean;
}) {
  const citations = sections.flatMap((section) => [
    ...section.findings.map((f) => f.citation),
    ...(section.passages ?? []),
  ]);
  const ids = Array.from(new Set(citations.map((c) => c.note_id)));
  const paired = sections.length > 1;
  return (
    <div className="askAnswer" aria-live="polite">
      <h3>
        {gathered ? "From your notes" : paired ? "Two questions" : "Answer"} ·{" "}
        {ids.length} {ids.length === 1 ? "source" : "sources"}
      </h3>
      {sections.map(({ question, findings, passages, recurring }, index) => {
        const groups = new Map<string, Citation[]>();
        for (const { answer, citation } of findings) {
          const group = groups.get(answer);
          if (group) group.push(citation);
          else groups.set(answer, [citation]);
        }
        return (
          <section key={index} className="askSection">
            <h4>{question}</h4>
            {!!recurring?.length && (
              <p className="recurring">
                Across these sources · {recurring.join(" · ")}
              </p>
            )}
            {!findings.length && !gathered && (
              <p>
                {passages?.length
                  ? "No direct answer. These passages may help."
                  : "I couldn’t find enough evidence for this question."}
              </p>
            )}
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
                    <button
                      className="askSource"
                      onClick={() => open(cite)}
                      disabled={busy}
                    >
                      {ids.length > 1 ? (
                        <b>{ids.indexOf(cite.note_id) + 1}</b>
                      ) : (
                        <FileText />
                      )}
                      <span>
                        {cite.title}
                        <small>
                          Open source · {new Date(cite.at).toLocaleDateString()}
                        </small>
                      </span>
                      <ChevronRight />
                    </button>
                  </div>
                ))}
              </div>
            ))}
            {!!findings.length && !!passages?.length && (
              <h4>Related writing</h4>
            )}
            {passages?.map((cite) => (
              <div className="askEvidence passage" key={cite.note_id}>
                <blockquote>{cite.quote}</blockquote>
                <button
                  className="askSource"
                  onClick={() => open(cite)}
                  disabled={busy}
                >
                  {cite.number ? <b>{cite.number}</b> : <FileText />}
                  <span>
                    {cite.title}
                    <small>
                      {cite.workspace && cite.workspace + " · "}Open source ·{" "}
                      {new Date(cite.at).toLocaleDateString()}
                    </small>
                  </span>
                  <ChevronRight />
                </button>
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
  close,
  saved,
}: {
  space: Workspace;
  close: () => void;
  saved?: (item: Item) => void;
}) {
  const [tab, setTab] = useState("Ask");
  const gather = tab === "Gather notes";
  const reflect = tab === "Reflect";
  const [owned, setOwned] = useState(false);
  const [writing, setWriting] = useState(false);
  const modified = useRef(false);
  const [contextId, setContextId] = useState<number>();
  const [expires, setExpires] = useState(0);
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<Result>();
  const [source, setSource] = useState<Evidence & { quote: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  const sources = sourcesOf(result);
  const reflection = result?.reflection;
  const hasPassages = result?.sections?.some((s) => s.passages?.length);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!expires) return;
    const timer = setTimeout(
      () => {
        setContextId(undefined);
        setExpires(0);
      },
      Math.max(0, expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expires]);

  function clearContext() {
    setExpires(0);
    setContextId(undefined);
    setResult(undefined);
    setError("");
  }

  async function run(prompt: string, cite?: Citation) {
    const value = prompt.trim();
    if ((!value && !cite) || busy) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setError("");
    setBusy(
      cite
        ? "Opening source…"
        : reflect
          ? "Reading your memories with local Qwen3…"
          : "Checking your workspace…",
    );
    try {
      if (cite) {
        const params = new URLSearchParams({
          at: cite.at,
          fingerprint: cite.fingerprint,
        });
        const row = await api<Evidence>(
          collection(cite.workspace_id ?? space.id) +
            "/" +
            cite.note_id +
            "/evidence?" +
            params,
          "GET",
          undefined,
          signal,
        );
        if (!signal.aborted) setSource({ ...row, quote: cite.quote });
      } else {
        setQuestion(value);
        if (reflect) {
          setResult(undefined);
          const row = await api<Reflection>(
            "/api/workspaces/" + space.id + "/reflect",
            "POST",
            { question: value, scope: owned ? "owned" : "workspace" },
            signal,
          );
          if (!signal.aborted) {
            setResult(reflectionResult(row));
            if (row.answer) setQuestion("");
          }
          return;
        }
        const row = await api<Result>(
          "/api/workspaces/" + space.id + "/ask",
          "POST",
          {
            question: value,
            mode: gather ? "gather" : "ask",
            context_id: !gather && expires > Date.now() ? contextId : undefined,
          },
          signal,
        );
        if (!signal.aborted) {
          setResult(row);
          const ids = Array.from(sourcesOf(row).keys());
          const direct = Array.from(
            new Set(
              row.sections?.flatMap((s) =>
                s.findings.map((f) => f.citation.note_id),
              ) ?? [],
            ),
          );
          setContextId(
            direct.length === 1
              ? direct[0]
              : ids.length === 1
                ? ids[0]
                : undefined,
          );
          setExpires(!gather && ids.length ? Date.now() + contextLifetime : 0);
          if (row.status !== "insufficient" || ids.length) setQuestion("");
          else if (contextId && row.sections?.length === 1)
            setQuestion(row.sections[0].question);
        }
      }
    } catch (err) {
      if (signal.aborted) return;
      if (
        err instanceof RequestError &&
        [401, 403, 404, 409].includes(err.status)
      )
        clearContext();
      setError(message(err));
    } finally {
      if (!signal.aborted) setBusy("");
    }
  }

  if (writing && result && saved) {
    const cancel = () => {
      if (
        !modified.current ||
        confirm("Discard your changes to this linked note?")
      ) {
        modified.current = false;
        setWriting(false);
      }
    };
    const text = result.sections
      .map((section) =>
        [
          section.question,
          ...(reflection ? ["AI reflection · " + reflection.answer] : []),
          ...section.findings.map((f) => f.answer + " — " + f.citation.title),
          ...(section.passages ?? []).map((p) => p.quote + " — " + p.title),
        ].join("\n\n"),
      )
      .join("\n\n");
    return (
      <Modal title="Linked note" close={cancel}>
        <p className="linkedIntro">
          Edit this draft or write your own reflection. The original items will
          appear as links.
        </p>
        <QuickNote
          space={space}
          sources={Array.from(sources.keys())}
          initial={text}
          saved={saved}
          dirty={(dirty) => {
            modified.current = dirty;
          }}
        />
        <button className="text cancelDraft" onClick={cancel}>
          <ArrowLeft /> Back
        </button>
      </Modal>
    );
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
          <LockKeyhole /> {reflect && owned ? "All my workspaces" : space.name}
          {result && (
            <button
              className="text"
              disabled={!!busy}
              onClick={() => {
                clearContext();
                setQuestion("");
                input.current?.focus();
              }}
            >
              New topic
            </button>
          )}
        </div>
        <div className="askTabs">
          {["Ask", "Reflect", "Gather notes"].map((name) => (
            <button
              key={name}
              disabled={!!busy}
              aria-pressed={tab === name}
              onClick={() => {
                if (tab !== name) {
                  clearContext();
                  setTab(name);
                }
              }}
            >
              {name}
            </button>
          ))}
        </div>
        {reflect && (
          <label className="followSource">
            Search
            <select
              value={owned ? "owned" : "workspace"}
              disabled={!!busy}
              onChange={(event) => {
                clearContext();
                setOwned(event.target.value === "owned");
              }}
            >
              <option value="workspace">This workspace</option>
              <option value="owned">All workspaces I own</option>
            </select>
          </label>
        )}
        {expires > 0 && sources.size > 0 && (
          <label className="followSource">
            Follow-up source
            <select
              disabled={!!busy}
              value={contextId ?? ""}
              onChange={(event) =>
                setContextId(Number(event.target.value) || undefined)
              }
            >
              <option value="">Whole workspace</option>
              {Array.from(sources, ([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
          </label>
        )}
        <form
          className="askForm"
          onSubmit={(e) => {
            e.preventDefault();
            void run(question);
          }}
        >
          <textarea
            ref={input}
            rows={1}
            enterKeyHint="send"
            aria-label="Question"
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void run(question);
              }
            }}
            maxLength={1800}
            placeholder={
              reflect
                ? "What patterns do you see in my study habits?"
                : gather
                  ? "What topic are you thinking about?"
                  : contextId
                    ? "Ask a follow-up"
                    : "Ask about your workspace"
            }
            value={question}
            readOnly={!!busy}
            onChange={(e) => {
              setQuestion(e.target.value);
              if (result?.status === "insufficient" && !hasPassages)
                clearContext();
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
        {!busy && !error && !result && (
          <p>
            {reflect
              ? "Qwen3 runs on this computer. It compares up to 12 relevant or recent passages and shows its sources. Each question starts fresh."
              : gather
                ? "Find ideas across your workspace and bring them together in one linked note."
                : "Ask in your own words. Open any source to check the answer."}
          </p>
        )}
        {result?.status === "answered" && (
          <p className="followHint">
            {!expires
              ? "Follow-up context expired. Ask a full question."
              : contextId
                ? "“It” refers to this source for five minutes. Name a new topic to search all items."
                : "Select a source for a short follow-up, or ask a full question."}
          </p>
        )}
        {reflection && (
          <section className="reflection" aria-live="polite">
            <h4>{reflection.question}</h4>
            {reflection.answer && <p>{reflection.answer}</p>}
            <small>
              Local Qwen3 · {reflection.memories.length} passages considered.
              Check interpretations against the originals.
            </small>
            {reflection.memories.length > reflection.sources.length && (
              <details>
                <summary>Other passages considered</summary>
                {reflection.memories
                  .filter((m) => !reflection.sources.includes(m.number!))
                  .map((m) => (
                    <button
                      key={m.note_id}
                      className="askSource"
                      disabled={!!busy}
                      onClick={() => void run(question, m)}
                    >
                      <b>{m.number}</b>
                      <span>
                        {m.title}
                        <small>
                          {m.workspace} · {m.quote}
                        </small>
                      </span>
                      <ChevronRight />
                    </button>
                  ))}
              </details>
            )}
          </section>
        )}
        {result && (result.status === "answered" || hasPassages) && (
          <AnswerSections
            gathered={gather || result.status === "gathered"}
            sections={result.sections}
            busy={!!busy}
            open={(cite) => void run(question, cite)}
          />
        )}
        {!!sources.size &&
          saved &&
          space.role !== "viewer" &&
          !(reflect && owned) && (
            <button
              className="outline"
              disabled={!!busy}
              onClick={() => setWriting(true)}
            >
              Make a linked note
            </button>
          )}
        {result?.status === "insufficient" &&
          !hasPassages &&
          !result.indexing && (
            <div role="status">
              <strong>I couldn’t find enough evidence.</strong>
              <p>
                Try a more specific question or search the library for related
                passages.
              </p>
            </div>
          )}
        {!!result?.indexing && (
          <p role="status">
            Some items are still being indexed. Ask again in a moment.
          </p>
        )}
      </section>
    </Modal>
  );
}
