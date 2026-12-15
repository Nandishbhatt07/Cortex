import { useState } from "react";
import { api, message } from "./library";
import { Modal } from "./shared";

export function Recovery({ close, reset = false }: { close: () => void; reset?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [done, setDone] = useState(false);
  async function submit(form: HTMLFormElement) {
    if (busy) return;
    setError("");
    setBusy(true);
    const data = Object.fromEntries(new FormData(form));
    try {
      if (reset) await api("/api/auth/recover", "POST", data);
      else setCode((await api<{ code: string }>("/api/auth/recovery-code", "POST", data)).code);
      form.reset();
      setDone(true);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={reset ? "Reset password" : "Account recovery"}
      close={() => {
        if (!busy && (!code || confirm("Have you saved this code? You cannot view it again.")))
          close();
      }}
    >
      <div className="recovery">
        {done ? (
          <div role="status">
            {reset ? (
              <p>
                Password changed. All sessions were signed out. Sign in again and generate a new
                recovery code.
              </p>
            ) : (
              <>
                <p>Save this single-use code in a password manager. You will only see it once.</p>
                <code>{code}</code>
              </>
            )}
            <button className="primary" onClick={close}>
              {reset ? "Back to sign in" : "I saved my code"}
            </button>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit(e.currentTarget);
            }}
          >
            {reset ? (
              <>
                <p>
                  Use the code you saved while signed in. Without it, Cortex cannot reset your
                  password. A reset signs out every session.
                </p>
                <label>
                  Username
                  <input
                    required
                    name="username"
                    autoComplete="username"
                    pattern="[A-Za-z0-9_]{3,32}"
                  />
                </label>
                <label>
                  Recovery code
                  <input
                    required
                    name="code"
                    maxLength={128}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
              </>
            ) : (
              <p>
                Generate a single-use code in case you forget your password. This replaces any
                previous code.
              </p>
            )}
            <label>
              {reset ? "New password" : "Current password"}
              <input
                name="password"
                type="password"
                minLength={12}
                maxLength={128}
                required
                autoComplete={reset ? "new-password" : "current-password"}
                placeholder={reset ? "At least 12 characters" : undefined}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy}>
              {busy ? "Working…" : reset ? "Reset password" : "Generate recovery code"}
            </button>
          </form>
        )}
      </div>
    </Modal>
  );
}
