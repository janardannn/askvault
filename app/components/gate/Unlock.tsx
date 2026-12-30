"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { NotDone, stopAsking, wayHere } from "@/lib/passkey";
import type { Safe } from "@/lib/safe";
import { useCanUsePasskeys, usePasskeys } from "@/lib/use-memory";
import { ConfirmButton } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { ErrorText, messageOf } from "./GateFrame";
import { Keep, PassphraseForm, useKeep } from "./Passphrase";

/**
 * Opens the lock with a fingerprint where there is a passkey, and with the
 * passphrase everywhere. With `prove` it only makes sure who is there. With
 * `atOnce` the browser asks for the fingerprint by itself, if this one has done so before.
 */
export function Unlock({ safe, prove = false, atOnce = false, onDone }: { safe: Safe; prove?: boolean; atOnce?: boolean; onDone?: () => void }) {
  const can = useCanUsePasskeys();
  const passkeys = usePasskeys(safe);
  const [minutes, setMinutes] = useKeep();
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isOffered = passkeys.length > 0 && can !== false;
  const now = useRef({ minutes, onDone });
  now.current = { minutes, onDone };

  const ask = useCallback(
    async (quietly: boolean) => {
      setBusy(true);
      setError(null);
      try {
        await (prove ? safe.proveWithPasskey() : safe.openWithPasskey(now.current.minutes));
        now.current.onDone?.();
      } catch (err) {
        if (!(err instanceof NotDone)) setError(messageOf(err));
        else if (!quietly) setError(`${messageOf(err)} Try again, or use the passphrase.`);
      } finally {
        setBusy(false);
      }
    },
    [safe, prove],
  );

  const asked = useRef(false);
  useEffect(() => {
    if (!atOnce || !can || !safe.here || asked.current || !document.hasFocus()) return;
    asked.current = true;
    void ask(true);
  }, [atOnce, can, safe, ask]);
  useEffect(() => stopAsking, []);

  if (!isOffered || typing)
    return (
      <PassphraseForm safe={safe} mode={prove ? "prove" : "open"} onDone={onDone}>
        {isOffered && (
          <button type="button" className="ghost" onClick={() => setTyping(false)}>
            Back
          </button>
        )}
      </PassphraseForm>
    );
  return (
    <div className="form">
      <button type="button" className="primary" disabled={busy} onClick={() => void ask(false)}>
        <Icon name="fingerprint" size={18} />
        {busy ? `Waiting for ${wayHere()}` : `Unlock with ${wayHere()}`}
      </button>
      {!prove && <Keep minutes={minutes} onChange={setMinutes} />}
      <button
        type="button"
        className="text-btn"
        onClick={() => {
          stopAsking();
          setTyping(true);
        }}
      >
        Use the passphrase instead
      </button>
      <ErrorText text={error} />
    </div>
  );
}

/** For a passphrase that was forgotten. It would also let in whoever sits at an open browser, so it takes a new sign-in first. */
export function StartOver({ safe, isSure, onSignIn, onDone, onProblem }: { safe: Safe; /** Whether the person signed in with Google a moment ago. */ isSure: () => boolean; onSignIn: () => void; onDone?: () => void; onProblem: (err: unknown) => void }) {
  const [, look] = useState(0);
  const [busy, setBusy] = useState(false);
  if (!isSure())
    return (
      <button type="button" className="ghost-sm" onClick={onSignIn}>
        Sign in again
      </button>
    );
  return (
    <ConfirmButton
      confirm="Delete it all and start over?"
      disabled={busy}
      onConfirm={() => {
        if (!isSure()) return look((n) => n + 1); // the page was left open for a while
        setBusy(true);
        safe
          .startOver()
          .then(onDone, onProblem)
          .finally(() => setBusy(false));
      }}
    >
      {busy ? "Deleting" : "Start over"}
    </ConfirmButton>
  );
}
