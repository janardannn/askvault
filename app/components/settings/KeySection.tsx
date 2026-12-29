"use client";

import { useState, type FormEvent } from "react";
import { checkKey, type Secrets } from "@/app/lib/key";
import { failure, Field, ResultLine, Row, type Result } from "./parts";

/** A stand-in until the key is on the server: a new one counts until the page is loaded again. */
export function KeySection({ secrets, onSecrets }: { secrets: Secrets; onSecrets: (s: Secrets) => void }) {
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<Result>(null);
  const [newKey, setNewKey] = useState("");
  const [keyResult, setKeyResult] = useState<Result>(null);

  async function testKey() {
    setBusy(true);
    const r = await checkKey(secrets.openrouter);
    setTest({ ok: r.ok, text: r.summary });
    setBusy(false);
  }

  async function replaceKey(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setKeyResult(null);
    try {
      const checked = await checkKey(newKey.trim());
      if (!checked.ok) {
        setKeyResult({ ok: false, text: `${checked.summary} Your current key is still in use.` });
        return;
      }
      onSecrets({ openrouter: newKey.trim() });
      setNewKey("");
      setTest(null);
      setKeyResult({ ok: true, text: "Your next message uses the new key." });
    } catch (err) {
      setKeyResult(failure(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h3>OpenRouter key</h3>
      <Row title={`Key ending in ${secrets.openrouter.slice(-4)}`} hint="Held until this page is closed. Only ever sent to OpenRouter.">
        <button type="button" className="ghost-sm" onClick={testKey} disabled={busy}>
          Test key
        </button>
      </Row>
      <ResultLine result={test} />

      <form className="set-form" onSubmit={replaceKey}>
        <h4>Replace the key</h4>
        <Field secret label="New key" value={newKey} onChange={setNewKey} placeholder="sk-or-v1-" />
        <button className="primary-sm" disabled={busy || !newKey.trim()}>
          Use new key
        </button>
        <ResultLine result={keyResult} />
      </form>
    </>
  );
}
