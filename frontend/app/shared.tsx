import { useEffect, useRef } from "react";
import { LoaderCircle, X } from "lucide-react";

export function Brand() {
  return (
    <div className="brand">
      <svg
        viewBox="0 0 40 40"
        aria-hidden="true"
        width="35"
        height="35"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.4"
      >
        {[0, 60, 120].map((angle) => (
          <ellipse
            key={angle}
            cx="20"
            cy="20"
            rx="8"
            ry="17"
            transform={`rotate(${angle} 20 20)`}
          />
        ))}
      </svg>
      Cortex
    </div>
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

export function TopicArt({ tags, select }: { tags: string[]; select?: (tag: string) => void }) {
  return (
    <div className="art">
      <svg aria-hidden="true" viewBox="0 0 360 170" fill="none">
        <g stroke="#afa0ea" strokeWidth="1.2">
          <path d="M9 110L64 52 93 133 182 79 230 149 282 45 340 93 303 130 182 79 137 12 64 52 182 79 282 45 253 8" />
          <path
            d="M9 110L93 133 136 158 182 79 253 8M303 130L230 149M64 52L32 18M282 45L353 15"
            strokeDasharray="4 4"
          />
        </g>
        {[
          [9, 110],
          [64, 52],
          [93, 133],
          [230, 149],
          [282, 45],
          [340, 93],
          [303, 130],
          [137, 12],
          [253, 8],
          [136, 158],
          [32, 18],
          [353, 15],
        ].map(([x, y], i) => (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={i % 3 === 0 ? 5 : 3.5}
            fill={["#a888f9", "#7c61dc", "#58b7ad"][i % 3]}
            stroke="white"
            strokeWidth="1.5"
          />
        ))}
        <circle cx="182" cy="79" r="36" fill="#8966ff" opacity=".13" />
        <circle cx="182" cy="79" r="26" fill="#7051df" />
        {[0, 60, 120].map((angle) => (
          <ellipse
            key={angle}
            cx="182"
            cy="79"
            rx="7"
            ry="16"
            stroke="white"
            strokeWidth="2.4"
            transform={`rotate(${angle} 182 79)`}
          />
        ))}
      </svg>
      {tags.slice(0, 3).map((tag, i) =>
        select ? (
          <button
            key={tag}
            className={"node n" + i}
            onClick={() => select(tag)}
            title={"Filter by " + tag}
          >
            #{tag}
          </button>
        ) : (
          <span key={tag} className={"node n" + i}>
            #{tag}
          </span>
        ),
      )}
    </div>
  );
}
