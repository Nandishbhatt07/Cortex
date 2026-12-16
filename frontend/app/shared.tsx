import { useEffect, useRef } from "react";
import { LoaderCircle, X } from "lucide-react";

export function Brand({ onInk = false }: { onInk?: boolean } = {}) {
  return (
    <div className="brand">
      <img
        alt="Cortex"
        src={onInk ? "/static/cortex-ink.svg" : "/static/cortex.svg"}
        width="158"
        height="32"
      />
    </div>
  );
}

export function WordCount({ text }: { text: string }) {
  const count = text.match(/\S+/gu)?.length ?? 0;
  return (
    <small className="wordCount">
      {count.toLocaleString()} {count === 1 ? "word" : "words"}
    </small>
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <div className="center" role="status">
      <LoaderCircle className="spin" />
      {label}…
    </div>
  );
}

export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea")?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="row">
        <h2>{title}</h2>
        <button className="icon" onClick={close} aria-label="Close dialog">
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function AccountFields({ register }: { register: boolean }) {
  return (
    <>
      <label>
        Username
        <input
          required
          name="username"
          autoComplete="username"
          pattern="[A-Za-z0-9_]{3,32}"
          title="3 to 32 letters, digits or underscores"
        />
      </label>
      <label>
        Password
        <input
          name="password"
          type="password"
          required
          autoComplete={register ? "new-password" : "current-password"}
          minLength={12}
          maxLength={128}
          placeholder={register ? "At least 12 characters" : undefined}
        />
      </label>
    </>
  );
}
