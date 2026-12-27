"use client";

import { useId, useState } from "react";

/** Asks once more before doing something that can't be undone. */
export function ConfirmButton({
  children,
  confirm,
  onConfirm,
  className = "ghost-sm",
  disabled,
  label,
}: {
  children: React.ReactNode;
  confirm: React.ReactNode;
  onConfirm: () => void;
  className?: string;
  disabled?: boolean;
  label?: string;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <button
      type="button"
      className={`${className} ${asking ? "danger" : ""}`}
      disabled={disabled}
      aria-label={asking ? undefined : label}
      title={asking ? undefined : label}
      onBlur={() => setAsking(false)}
      onClick={() => {
        if (!asking) return setAsking(true);
        setAsking(false);
        onConfirm();
      }}
    >
      {asking ? confirm : children}
    </button>
  );
}

export function CopyButton({ text, label = "Copy", className = "ghost-sm" }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          },
          () => {},
        )
      }
    >
      <span role="status">{copied ? "Copied" : label}</span>
    </button>
  );
}

export function Toggle({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      className={`set-toggle ${on ? "on" : ""}`}
      onClick={() => onChange(!on)}
    >
      <span />
    </button>
  );
}

/** Two or three choices side by side, one always chosen. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string; hint?: string }[];
  onChange: (id: T) => void;
}) {
  const name = useId();
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.id} className={o.id === value ? "on" : ""} title={o.hint}>
          <input type="radio" name={name} checked={o.id === value} onChange={() => onChange(o.id)} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <div className="loading" role="status">
      <span className="thinking" aria-hidden>
        <span /> <span /> <span />
      </span>
      {label}
    </div>
  );
}
