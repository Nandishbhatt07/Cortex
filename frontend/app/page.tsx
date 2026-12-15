"use client";

import { useEffect, useState } from "react";
import { ArrowRight, RotateCw } from "lucide-react";
import { Account, Workspace, RequestError, api, message } from "./library";
import { Brand, Loading, AccountFields } from "./shared";
import { CaptureReview, Draft, readCapture } from "./capture";
import { Connection } from "./journal";
import { Recovery } from "./recovery";
import { Dashboard } from "./dashboard";

type Session = { user: Account; spaces: Workspace[] };

export default function Home() {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function open() {
    setError("");
    setLoading(true);
    try {
      const user = await api<Account>("/api/auth/me");
      const spaces = await api<Workspace[]>("/api/workspaces");
      if (!spaces.length) throw new Error("No workspace available.");
      setSession({ user, spaces });
    } catch (err) {
      if (!(err instanceof RequestError && err.status === 401)) setError(message(err));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (window.location.hash.startsWith("#capture?")) {
      setDraft(readCapture(window.location.hash));
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + window.location.search,
      );
    }
    void open();
  }, []);

  if (loading) return <Loading label="Opening your library" />;
  if (error)
    return (
      <div className="center">
        <Brand />
        <p role="alert">{error}</p>
        <button className="primary" onClick={open}>
          <RotateCw />
          Retry
        </button>
      </div>
    );
  if (!session) return <Welcome onReady={open} capturing={!!draft} />;
  if (draft)
    return (
      <CaptureReview
        draft={draft}
        user={session.user}
        spaces={session.spaces}
        done={(id) => {
          if (id)
            setSession({
              ...session,
              spaces: [...session.spaces].sort((a, b) => Number(b.id === id) - Number(a.id === id)),
            });
          setDraft(null);
        }}
      />
    );
  return (
    <Dashboard
      connection={<Connection />}
      user={session.user}
      initialSpaces={session.spaces}
      onExit={() => setSession(null)}
    />
  );
}

function Welcome({ onReady, capturing }: { onReady: () => void; capturing: boolean }) {
  const [recover, setRecover] = useState(false);
  const [register, setRegister] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function signIn(form?: HTMLFormElement) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const path = !form ? "demo" : register ? "register" : "login";
      await api(
        "/api/auth/" + path,
        "POST",
        form ? Object.fromEntries(new FormData(form)) : undefined,
      );
      onReady();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }

  return (
    <main className="welcome">
      <div className="frontispiece">
        <Brand />
        <h1>
          A home for
          <br />
          your <em>thoughts.</em>
        </h1>
        <p>
          Capture a passing idea. Trace its connections. Pick up a conversation where you left off.
        </p>
        <svg aria-hidden="true" viewBox="0 0 700 260" preserveAspectRatio="none" fill="none">
          {Array.from({ length: 25 }, (_, i) => (
            <path
              key={i}
              stroke="#b25532"
              strokeOpacity={0.66 - i * 0.018}
              strokeWidth="1.2"
              d={
                "M-10 " +
                (122 + i * 8) +
                " C195 " +
                (310 + i * 3) +
                " 270 " +
                (-50 + i * 15) +
                " 455 " +
                (125 + i * 6) +
                " S650 " +
                (200 - i * 7) +
                " 730 " +
                (126 - i * 5)
              }
            />
          ))}
          <circle cx="455" cy="125" r="7" fill="#a64226" />
          <circle cx="455" cy="125" r="14" stroke="#a64226" />
        </svg>
      </div>
      {recover && <Recovery reset close={() => setRecover(false)} />}
      <form
        className="login"
        onSubmit={(e) => {
          e.preventDefault();
          void signIn(e.currentTarget);
        }}
      >
        {capturing && <p>Sign in to review your bookmark.</p>}
        <h2>{register ? "Create your account" : "Sign in"}</h2>
        <p>
          {register ? "Your library will be stored on this computer." : "Open your local library."}
        </p>
        <AccountFields register={register} />
        {!register && (
          <button
            className="text forgot"
            type="button"
            disabled={busy}
            onClick={() => setRecover(true)}
          >
            Forgot password?
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? "Opening…" : register ? "Create account" : "Sign in"}
          <ArrowRight />
        </button>
        <button
          type="button"
          className="text"
          disabled={busy}
          onClick={() => {
            setRegister(!register);
            setError("");
          }}
        >
          {register ? "Already have an account? Sign in" : "Create a local account"}
        </button>
        <hr />
        <button type="button" className="outline" disabled={busy} onClick={() => signIn()}>
          Explore a sample library
        </button>
        <small>Demo access ends at sign-out or after 24 hours.</small>
      </form>
    </main>
  );
}
