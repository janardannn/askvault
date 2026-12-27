"use client";

import { useState, type FormEvent } from "react";
import { changePassphrase, checkKey, updateSecrets, type Secrets } from "@/lib/secrets";
import { useWorkspace } from "@/lib/use-workspace";
import { failure, Field, ResultLine, Row, type Result } from "./parts";

export function KeySection({ secrets, onSecrets }: { secrets: Secrets; onSecrets: (s: Secrets) => void }) {
  const { storage } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<Result>(null);
  const [newKey, setNewKey] = useState("");
  const [keyPass, setKeyPass] = useState("");
  const [keyResult, setKeyResult] = useState<Result>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [passResult, setPassResult] = useState<Result>(null);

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
      onSecrets(await updateSecrets(keyPass, { openrouter: newKey.trim() }));
      setNewKey("");
      setKeyPass("");
      setTest(null);
      setKeyResult({ ok: true, text: "New key saved. Your next message uses it." });
    } catch (err) {
      setKeyResult(failure(err));
    } finally {
      setBusy(false);
    }
  }

  async function replacePass(e: FormEvent) {
    e.preventDefault();
    if (next.length < 6) return setPassResult({ ok: false, text: "Use at least 6 characters." });
    setBusy(true);
    setPassResult(null);
    try {
      await changePassphrase(current, next);
      const used = next;
      setCurrent("");
      setNext("");
      setPassResult({ ok: true, text: "Passphrase changed. Use the new one next time." });
      await storage.passphraseChanged(used).catch(() =>
        setPassResult({
          ok: false,
          text: "The passphrase changed in this browser, but your database couldn't be updated. Other devices still need the old one. Open Storage and choose Sync now to try again.",
        }),
      );
    } catch (err) {
      setPassResult(failure(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h3>OpenRouter key</h3>
      <Row title={`Key ending in ${secrets.openrouter.slice(-4)}`} hint="Encrypted in this browser. Only ever sent to OpenRouter.">
        <button type="button" className="ghost-sm" onClick={testKey} disabled={busy}>
          Test key
        </button>
      </Row>
      <ResultLine result={test} />

      <form className="set-form" onSubmit={replaceKey}>
        <h4>Replace the key</h4>
        <Field secret label="New key" value={newKey} onChange={setNewKey} placeholder="sk-or-v1-" />
        <Field secret label="Your passphrase" value={keyPass} onChange={setKeyPass} autoComplete="current-password" />
        <button className="primary-sm" disabled={busy || !newKey.trim() || !keyPass}>
          Save new key
        </button>
        <ResultLine result={keyResult} />
      </form>

      <form className="set-form" onSubmit={replacePass}>
        <h4>Change the passphrase</h4>
        <Field secret label="Current passphrase" value={current} onChange={setCurrent} autoComplete="current-password" />
        <Field secret label="New passphrase" value={next} onChange={setNext} autoComplete="new-password" />
        <button className="primary-sm" disabled={busy || !current || !next}>
          Change passphrase
        </button>
        <ResultLine result={passResult} />
      </form>
    </>
  );
}
