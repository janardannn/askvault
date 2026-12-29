"use client";

import { useState, type FormEvent } from "react";
import { SHORTEST_PASSPHRASE, WrongPassphrase } from "@/lib/lock";
import type { Safe } from "@/lib/safe";
import { Icon, IconButton } from "../ui/Icon";
import { ErrorText, messageOf } from "./GateFrame";

/** Not a password field, so that no browser offers to keep it. */
export function SecretField({ label, value, onChange, hint, focus }: { label: string; value: string; onChange: (value: string) => void; hint?: string; focus?: boolean }) {
  const [shown, setShown] = useState(false);
  return (
    <label>
      {label}
      <span className="secret-box one">
        <textarea
          className={`field ${shown ? "" : "secret"}`}
          rows={1}
          value={value}
          autoFocus={focus}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => onChange(e.target.value.replace(/\n/g, ""))}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }}
        />
        <IconButton icon="eye" label={shown ? "Hide it" : "Show it"} aria-pressed={shown} onClick={() => setShown(!shown)} />
      </span>
      {hint && <span className="fineprint">{hint}</span>}
    </label>
  );
}

const Keep = ({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) => (
  <label className="tick">
    <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
    <span>
      Keep it open in this browser for 7 days
      <small>Only on a computer that nobody else uses.</small>
    </span>
  </label>
);

/** One form for a first passphrase, opening with it, and changing it. */
export function PassphraseForm({ safe, mode, onDone, children }: { safe: Safe; mode: "create" | "open" | "change"; onDone?: () => void; children?: React.ReactNode }) {
  const [now, setNow] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isNew = mode !== "open";
  const enough = (mode === "create" || now) && (!isNew || (next.length >= SHORTEST_PASSPHRASE && again));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!enough || busy) return;
    if (isNew && next !== again) return setError("The two aren’t the same. Type it once more.");
    const first = (e.currentTarget as HTMLFormElement).querySelector("textarea");
    setBusy(true);
    setError(null);
    try {
      if (mode === "create") await safe.create(next, keep);
      else if (mode === "open") await safe.open(now, keep);
      else await safe.change(now, next);
      setNow("");
      setNext("");
      setAgain("");
      onDone?.();
    } catch (err) {
      setError(messageOf(err));
      if (err instanceof WrongPassphrase) first?.select(); // typing again replaces it, since nobody sees what is there
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit}>
      {mode !== "create" && <SecretField label={mode === "open" ? "Your passphrase" : "Passphrase now"} value={now} onChange={setNow} focus />}
      {isNew && (
        <>
          <SecretField label={mode === "create" ? "Passphrase" : "New passphrase"} value={next} onChange={setNext} hint={`At least ${SHORTEST_PASSPHRASE} characters. Four or five words in a row are strong, and easy to remember.`} />
          <SecretField label="Once more" value={again} onChange={setAgain} />
          <p className="set-warning">
            <strong>Nobody can recover it.</strong> askvault never gets to see it. If you forget it, the saved copy of your notes and the memory are lost. Your chats, reports and the notes themselves aren’t. Write it down, or put it in a password manager.
          </p>
        </>
      )}
      {mode !== "change" && <Keep on={keep} onChange={setKeep} />}
      <div className="setup-row">
        {children}
        <button type="submit" className="primary" disabled={!enough || busy}>
          <Icon name="lock" size={17} />
          {busy ? "One moment" : mode === "create" ? "Set passphrase" : mode === "open" ? "Open" : "Change passphrase"}
        </button>
      </div>
      <ErrorText text={error} />
    </form>
  );
}
