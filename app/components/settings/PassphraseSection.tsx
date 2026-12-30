"use client";

import { useState } from "react";
import { shortDate } from "@/app/lib/format";
import { whatItReads } from "@/lib/memory/teacher";
import { NotDone, wayHere } from "@/lib/passkey";
import type { Safe } from "@/lib/safe";
import { useSettings } from "@/lib/settings";
import { useAccount, useJustSignedIn } from "@/lib/use-account";
import { useCanUsePasskeys, useMemory, usePasskeys, useSafeState } from "@/lib/use-memory";
import { messageOf } from "../gate/GateFrame";
import { PassphraseForm, SecretField } from "../gate/Passphrase";
import { StartOver } from "../gate/Unlock";
import { ConfirmButton, Loading } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { failure, ResultLine, Row, type Result } from "./parts";

/** The passphrase that locks the chats, the memory and the saved copy of the notes. */
export function PassphraseSection({ children }: { children?: React.ReactNode }) {
  const { safe, problem, chatsLeft, tryAgain } = useMemory();
  const state = useSafeState();
  const settings = useSettings();
  const { learn } = settings.memory;
  const [changing, setChanging] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const { me, signOut, onStartedOver } = useAccount();
  const isSure = useJustSignedIn(me);
  if (!safe) return null;

  return (
    <>
      <h3>Passphrase</h3>
      <p className="set-lead">
        askvault only opens with it. It also locks your chats, reports, memory and the saved copy of your notes, here in the browser, so nobody can read or recover them in your database without it. Neither can askvault’s server. What a question needs of them still goes along with it to the model.
        {learn && ` ${whatItReads(settings)} You can switch that off under Memory.`}
      </p>
      {problem && (
        <p className="set-warning" role="alert">
          {problem}{" "}
          <button type="button" className="text-btn" onClick={tryAgain}>
            Try again
          </button>
        </p>
      )}
      {chatsLeft && state.is === "open" && (
        <p className="set-warning" role="alert">
          Some chats from before may not be locked with your passphrase yet. Until they are, askvault’s server could still read those.{" "}
          <button type="button" className="text-btn" onClick={tryAgain}>
            Try again
          </button>
        </p>
      )}
      {state.is === "unknown" ? (
        !problem && <Loading label="Looking for your passphrase" />
      ) : state.is === "none" ? (
        <PassphraseForm key="create" safe={safe} mode="create" onDone={() => setResult({ ok: true, text: "Your passphrase is set." })} />
      ) : state.is === "closed" ? (
        <PassphraseForm key="open" safe={safe} mode="open" />
      ) : (
        <>
          <Row title="Open in this browser" hint="For as long as you chose when you entered it. To choose another time, lock it and enter it again.">
            <button type="button" className="ghost-sm" onClick={() => void safe.close()}>
              <Icon name="lock" size={14} />
              Lock now
            </button>
          </Row>
          <Passkeys safe={safe} onResult={setResult} />
          <Row title="Change the passphrase" hint="What is saved stays, and so do your passkeys. An older copy of your database still opens with the old one, so if somebody else knows that, start over below.">
            <button type="button" className="ghost-sm" aria-expanded={changing} onClick={() => setChanging(!changing)}>
              {changing ? "Close" : "Change"}
            </button>
          </Row>
          {changing && (
            <PassphraseForm
              safe={safe}
              mode="change"
              onDone={() => {
                setChanging(false);
                setResult({ ok: true, text: "Your passphrase is changed." });
              }}
            />
          )}
        </>
      )}
      {children}
      {state.is !== "none" && (state.is !== "unknown" || problem) && (
        <Row title="Forgot it?" hint="Start over with a new one. This deletes all your chats and reports, the memory and the saved copy of your notes for good. The notes themselves and your settings stay. While askvault is open, you can still export your chats first under Settings, Database, and import them again afterwards. So that nobody else does this at your browser, it only works right after signing in with Google.">
          <StartOver safe={safe} isSure={isSure} onSignIn={() => void signOut().catch((err) => setResult(failure(err)))} onDone={onStartedOver} onProblem={(err) => setResult(failure(err))} />
        </Row>
      )}
      <ResultLine result={result} />
    </>
  );
}

/** Fingerprints and the like that open askvault in place of the passphrase. */
function Passkeys({ safe, onResult }: { safe: Safe; onResult: (result: Result) => void }) {
  const can = useCanUsePasskeys();
  const passkeys = usePasskeys(safe);
  const [adding, setAdding] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const way = wayHere();
  const attempt = async (work: () => Promise<void>, text: string) => {
    setBusy(true);
    onResult(null);
    try {
      await work();
      onResult({ ok: true, text });
      setAdding(false);
      setPassphrase("");
    } catch (err) {
      onResult({ ok: false, text: err instanceof NotDone ? `${way.replace(/^y/, "Y")} wasn’t set up. You can try again.` : messageOf(err) });
    } finally {
      setBusy(false);
    }
  };
  if (!passkeys.length && can === null) return null;
  return (
    <>
      <Row
        title={`Unlock with ${way}`}
        hint={
          can === false
            ? "This browser or computer can’t do it. It takes a fingerprint reader or the like, and a recent Chrome, Edge, Safari or Firefox."
            : safe.here
              ? "It is on in this browser. The passphrase keeps working."
              : "Opens askvault without typing. Your passphrase stays the way back in on other devices, so don’t forget it."
        }
      >
        {can && !safe.here && (
          <button type="button" className="ghost-sm" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            {adding ? "Close" : "Set up"}
          </button>
        )}
      </Row>
      {adding && !safe.here && (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (passphrase && !busy) void attempt(() => safe.addPasskey(passphrase), `Done. ${way.replace(/^y/, "Y")} opens askvault from now on.`);
          }}
        >
          <SecretField label="Your passphrase, once more" value={passphrase} onChange={setPassphrase} focus />
          <div className="setup-row">
            <button type="submit" className="primary" disabled={!passphrase || busy}>
              <Icon name="fingerprint" size={17} />
              {busy ? "One moment" : "Go on"}
            </button>
          </div>
        </form>
      )}
      {passkeys.length > 0 && (
        <ul className="plain-list passkeys" aria-label="Passkeys that open askvault">
          {passkeys.map((p) => (
            <li key={p.id}>
              <Icon name="fingerprint" size={15} />
              <span className="list-main">
                {p.name}, added {shortDate(p.at)}
                {p.id === safe.here && ", used in this browser"}
              </span>
              <ConfirmButton label={`Remove the passkey of ${p.name}`} confirm="Remove it?" disabled={busy} onConfirm={() => void attempt(() => safe.removePasskey(p.id), "Removed. It doesn’t open askvault any more.")}>
                Remove
              </ConfirmButton>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
