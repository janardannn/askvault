"use client";

import { useState } from "react";
import { whatItReads } from "@/lib/memory/teacher";
import { useSettings } from "@/lib/settings";
import { useMemory, useSafeState } from "@/lib/use-memory";
import { PassphraseForm } from "../gate/Passphrase";
import { ConfirmButton, Loading } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { failure, ResultLine, Row, type Result } from "./parts";

/** The passphrase that locks the memory and the saved copy of the notes. */
export function PassphraseSection({ children }: { children?: React.ReactNode }) {
  const { safe, problem, tryAgain } = useMemory();
  const state = useSafeState();
  const settings = useSettings();
  const { learn } = settings.memory;
  const [changing, setChanging] = useState(false);
  const [result, setResult] = useState<Result>(null);
  if (!safe) return null;

  async function startOver() {
    setResult(null);
    try {
      await safe!.startOver();
      setResult({ ok: true, text: "Deleted. You can set a new passphrase now." });
    } catch (err) {
      setResult(failure(err));
    }
  }

  return (
    <>
      <h3>Passphrase</h3>
      <p className="set-lead">
        It locks your memory and the saved copy of your notes, here in the browser. They are only saved locked, so nobody can read or recover them there without your passphrase. What a question needs of them goes along with it to the model.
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
          <Row title="Change the passphrase" hint="What is saved stays. An older copy of your database still opens with the old one, so if somebody else knows that, start over below.">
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
        <Row title="Forgot it?" hint="Start over with a new one. This deletes the memory and the saved copy of your notes for good. Your chats, reports and the notes themselves stay.">
          <ConfirmButton confirm="Delete both and start over?" onConfirm={() => void startOver()}>
            Start over
          </ConfirmButton>
        </Row>
      )}
      <ResultLine result={result} />
    </>
  );
}
