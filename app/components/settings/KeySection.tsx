"use client";

import { useState } from "react";
import { shortDate } from "@/app/lib/format";
import { checkKey, removeKey } from "@/lib/account";
import { useAccount } from "@/lib/use-account";
import { ConnectKey } from "../gate/ConnectKey";
import { ConfirmButton } from "../ui/controls";
import { failure, ResultLine, Row, type Result } from "./parts";

const SOON = 14 * 86_400_000;

/** The key that pays for the models. Only its last characters ever come back from the server. */
export function KeySection({ onKey }: { /** A new key is there. */ onKey: () => void }) {
  const { me, onMe, keyProblem, leaveFor } = useAccount();
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState(!!keyProblem);
  const [result, setResult] = useState<Result>(null);
  const { key } = me;

  async function run(work: () => Promise<Result>) {
    setBusy(true);
    setResult(null);
    try {
      setResult(await work());
    } catch (err) {
      setResult(failure(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h3>OpenRouter key</h3>
      {keyProblem && (
        <p className="set-warning" role="alert">
          {keyProblem}
        </p>
      )}
      {key ? (
        <>
          <Row
            title={`Key ending in ${key.last4}`}
            hint={`Kept encrypted on the server, which adds it to your questions. ${key.connected ? "OpenRouter made it for askvault." : "You pasted it."}${key.expiresAt ? ` It ends on ${shortDate(key.expiresAt)}.` : ""}`}
          >
            <button type="button" className="ghost-sm" disabled={busy} onClick={() => void run(async () => checkKey().then((r) => ({ ok: r.ok, text: r.summary })))}>
              Test key
            </button>
          </Row>
          {key.expiresAt !== null && key.expiresAt - Date.now() < SOON && <p className="set-warning">This key ends soon. Connect OpenRouter again below, and askvault goes on without a break.</p>}
          <Row title="What it may spend" hint="Its limit, what was spent, and your credit are on OpenRouter’s own pages.">
            <a className="ghost-sm" href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener noreferrer">
              Open OpenRouter
            </a>
          </Row>
          <Row title="Use another key" hint="Your chats stay as they are. The next question uses the new one.">
            <button type="button" className="ghost-sm" aria-expanded={replacing} onClick={() => setReplacing(!replacing)}>
              {replacing ? "Close" : "Replace"}
            </button>
          </Row>
          <Row title="Remove the key" hint="Nothing can be asked until there is a new one. Chats, reports and settings stay. To make it useless for good, delete it on OpenRouter too.">
            <ConfirmButton
              confirm="Remove it?"
              disabled={busy}
              onConfirm={() =>
                void run(async () => {
                  onMe(await removeKey());
                  return { ok: true, text: "The key is removed." };
                })
              }
            >
              Remove key
            </ConfirmButton>
          </Row>
        </>
      ) : (
        <p className="set-lead">There is no key, so no model can answer. Everything you have saved is still here.</p>
      )}
      {(replacing || !key) && (
        <ConnectKey
          go={leaveFor}
          onDone={(next) => {
            onMe(next);
            setReplacing(false);
            setResult({ ok: true, text: "New key saved. Your next question uses it." });
            onKey();
          }}
        />
      )}
      <ResultLine result={result} />
    </>
  );
}
