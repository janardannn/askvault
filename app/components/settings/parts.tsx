"use client";

import { WrongPassphrase } from "@/lib/secrets";

export type Result = { ok: boolean; text: string } | null;

export function ResultLine({ result }: { result: Result }) {
  if (!result) return null;
  return (
    <p className={`set-result ${result.ok ? "ok" : "bad"}`} role={result.ok ? "status" : "alert"}>
      {result.text}
    </p>
  );
}

export function Row({ title, hint, children }: { title: React.ReactNode; hint?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-row-text">
        <strong>{title}</strong>
        {hint && <span>{hint}</span>}
      </div>
      {children && <div className="set-row-side">{children}</div>}
    </div>
  );
}

export function Field(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  secret?: boolean;
  autoComplete?: string;
  placeholder?: string;
}) {
  return (
    <label>
      {props.label}
      <input
        type={props.secret ? "password" : "text"}
        className="field"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        autoComplete={props.autoComplete ?? "off"}
        placeholder={props.placeholder}
        spellCheck={false}
      />
    </label>
  );
}

export const failure = (err: unknown): Result => ({
  ok: false,
  text:
    err instanceof WrongPassphrase
      ? "That passphrase isn't right. Nothing was changed."
      : err instanceof Error && err.message
        ? err.message
        : "That didn't work. Nothing was changed.",
});
