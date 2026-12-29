"use client";

import { useEffect, useState, type FormEvent } from "react";
import { SHORTEST_PASSPHRASE, WrongPassphrase } from "@/lib/lock";
import { lastChoice } from "@/lib/lock-store";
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

const HOUR = 60;
const DAY = 24 * HOUR;
const TIMES = [
  { name: "Minutes", list: [[15, "15 minutes"], [30, "30 minutes"]] },
  { name: "Hours", list: [[HOUR, "1 hour"], [2 * HOUR, "2 hours"], [4 * HOUR, "4 hours"], [8 * HOUR, "8 hours"]] },
  { name: "Days", list: [[DAY, "1 day"], [7 * DAY, "7 days"], [30 * DAY, "30 days"]] },
] as const;

/** How long this browser keeps it open. It never asks while the app is open. */
const Keep = ({ minutes, onChange }: { minutes: number; onChange: (minutes: number) => void }) => (
  <label>
    Remember on this browser
    <select className="field" value={minutes} onChange={(e) => onChange(Number(e.target.value))}>
      <option value={0}>Until I close or reload this page</option>
      {TIMES.map(({ name, list }) => (
        <optgroup key={name} label={name}>
          {list.map(([value, label]) => (
            <option key={value} value={value}>
              For {label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
    <span className="fineprint">{minutes > 0 ? "Only on a computer that nobody else uses. It isn’t asked for again while askvault stays open." : "Choose a time, and it isn’t asked for again until then."}</span>
  </label>
);
const isOffered = (minutes: number) => TIMES.some(({ list }) => list.some(([value]) => value === minutes));

/** One form for a first passphrase, opening with it, and changing it. */
export function PassphraseForm({ safe, mode, onDone, children }: { safe: Safe; mode: "create" | "open" | "change"; onDone?: () => void; children?: React.ReactNode }) {
  const [now, setNow] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [keep, setKeep] = useState<number | null>(null); // minutes, once chosen here
  const [before, setBefore] = useState(0);
  useEffect(() => {
    let live = true;
    void lastChoice().then((minutes) => live && isOffered(minutes) && setBefore(minutes));
    return () => void (live = false);
  }, []);
  const minutes = keep ?? before;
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
      if (mode === "create") await safe.create(next, minutes);
      else if (mode === "open") await safe.open(now, minutes);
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
      {mode !== "change" && <Keep minutes={minutes} onChange={setKeep} />}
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
