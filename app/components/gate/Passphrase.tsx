"use client";

import { useEffect, useState, type FormEvent } from "react";
import { SHORTEST_PASSPHRASE, WrongPassphrase } from "@/lib/lock";
import { keepChoice, lastChoice } from "@/lib/lock-store";
import { CantHoldKey, NotDone, wayHere } from "@/lib/passkey";
import type { Safe } from "@/lib/safe";
import { useCanUsePasskeys, usePasskeys } from "@/lib/use-memory";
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
export const Keep = ({ minutes, onChange }: { minutes: number; onChange: (minutes: number) => void }) => (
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

/** How long it is kept, in minutes. What is chosen is offered again until something else is, also when nothing was opened with it. */
export function useKeep(): [minutes: number, choose: (minutes: number) => void] {
  const [chosen, setChosen] = useState<number | null>(null);
  const [before, setBefore] = useState(0);
  useEffect(() => {
    let live = true;
    void lastChoice().then((minutes) => live && isOffered(minutes) && setBefore(minutes));
    return () => void (live = false);
  }, []);
  const choose = (minutes: number) => {
    setChosen(minutes);
    void keepChoice(minutes);
  };
  return [chosen ?? before, choose];
}

const BUTTONS = { create: "Set passphrase", open: "Open", prove: "Open", change: "Change passphrase" };

/** One form for a first passphrase, opening with it, changing it, and "prove": making sure that it is the person, while it is open. */
export function PassphraseForm({ safe, mode, onDone, children }: { safe: Safe; mode: keyof typeof BUTTONS; onDone?: () => void; children?: React.ReactNode }) {
  const [now, setNow] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [minutes, setMinutes] = useKeep();
  const can = useCanUsePasskeys();
  const isOffered = can && mode === "open" && !safe.here;
  /** Whoever forgot the passphrase can still change it, as long as a fingerprint opens the lock. */
  const canForget = usePasskeys(safe).length > 0 && can && mode === "change";
  const [forgot, setForgot] = useState(false);
  const byPasskey = canForget && forgot;
  const [withPasskey, setWithPasskey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isNew = mode === "create" || mode === "change";
  const enough = (mode === "create" || byPasskey || now) && (!isNew || (next.length >= SHORTEST_PASSPHRASE && again));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!enough || busy) return;
    if (isNew && next !== again) return setError("The two aren’t the same. Type it once more.");
    const first = (e.currentTarget as HTMLFormElement).querySelector("textarea");
    setBusy(true);
    setError(null);
    try {
      if (mode === "create") await safe.create(next, minutes);
      else if (mode === "prove") await safe.prove(now);
      else if (mode === "change") await safe.change(byPasskey ? null : now, next);
      else {
        if (withPasskey) await safe.addPasskey(now); // first, since this form is gone once it is open
        await safe.open(now, minutes);
      }
      setNow("");
      setNext("");
      setAgain("");
      setForgot(false);
      onDone?.();
    } catch (err) {
      const isWithout = withPasskey && (err instanceof NotDone || err instanceof CantHoldKey);
      setError(isWithout ? `${wayHere().replace(/^y/, "Y")} wasn’t set up. ${err instanceof CantHoldKey ? `${err.message} Or p` : "P"}ress Open to go on without it.` : messageOf(err));
      if (isWithout) setWithPasskey(false);
      if (err instanceof WrongPassphrase) first?.select(); // typing again replaces it, since nobody sees what is there
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit}>
      {mode !== "create" && !byPasskey && <SecretField label={mode === "change" ? "Passphrase now" : "Your passphrase"} value={now} onChange={setNow} focus />}
      {canForget && (
        <button type="button" className="text-btn" aria-pressed={forgot} onClick={() => setForgot(!forgot)}>
          {forgot ? "Type the current passphrase instead" : `Forgot it? Show with ${wayHere()} that it’s you`}
        </button>
      )}
      {isNew && (
        <>
          <SecretField label={mode === "create" ? "Passphrase" : "New passphrase"} value={next} onChange={setNext} hint={`At least ${SHORTEST_PASSPHRASE} characters. Four or five words in a row are strong, and easy to remember.`} />
          <SecretField label="Once more" value={again} onChange={setAgain} />
          <p className="set-warning">
            <strong>Nobody can recover it.</strong> askvault never gets to see it. If you forget it, all your chats and reports are lost, and so are the memory and the saved copy of your notes. The notes themselves aren’t. Write it down, or put it in a password manager.
          </p>
        </>
      )}
      {(mode === "create" || mode === "open") && <Keep minutes={minutes} onChange={setMinutes} />}
      {isOffered && (
        <label className="tick">
          <input type="checkbox" checked={withPasskey} onChange={(e) => setWithPasskey(e.target.checked)} />
          <span>
            Unlock with {wayHere()} next time
            <small>Your browser asks for it once now. The passphrase keeps working.</small>
          </span>
        </label>
      )}
      <div className="setup-row">
        {children}
        <button type="submit" className="primary" disabled={!enough || busy}>
          <Icon name="lock" size={17} />
          {busy ? (byPasskey ? `Waiting for ${wayHere()}` : "One moment") : BUTTONS[mode]}
        </button>
      </div>
      <ErrorText text={error} />
    </form>
  );
}
