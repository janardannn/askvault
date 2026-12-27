"use client";

import { useState } from "react";
import type { Secrets } from "@/lib/secrets";
import { useWorkspace } from "@/lib/use-workspace";
import { failure, Field, ResultLine, type Result } from "./parts";

export function DatabaseForm({ onSecrets }: { onSecrets: (s: Secrets) => void }) {
  const { storage } = useWorkspace();
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  // saving is only offered for exactly what was tested
  const [tested, setTested] = useState<string | null>(null);
  const cfg = { url: url.trim(), token: token.trim() };
  const ready = tested === JSON.stringify(cfg);

  async function test() {
    setBusy(true);
    setResult(null);
    try {
      const r = await storage.testDatabase(cfg);
      setResult({ ok: r.ok, text: r.message });
      setTested(r.ok ? JSON.stringify(cfg) : null);
    } catch (err) {
      setResult(failure(err));
    } finally {
      setBusy(false);
    }
  }
  async function connect(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return test();
    setBusy(true);
    setResult(null);
    try {
      onSecrets(await storage.connectDatabase(cfg, pass));
    } catch (err) {
      setResult(failure(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="set-form" onSubmit={connect}>
      <h4>Connect a database</h4>
      <Field label="Address" value={url} onChange={setUrl} placeholder="libsql://name-you.turso.io" />
      <Field secret label="Token" value={token} onChange={setToken} />
      <Field secret label="Your passphrase" value={pass} onChange={setPass} autoComplete="current-password" />
      <p className="side-note">The token is saved with your key, encrypted with your passphrase.</p>
      <div className="set-actions">
        <button type="button" className="ghost-sm" onClick={test} disabled={busy || !cfg.url || !cfg.token}>
          Test connection
        </button>
        <button className="primary-sm" disabled={busy || !ready || !pass}>
          Connect
        </button>
      </div>
      <ResultLine result={result} />
    </form>
  );
}

export function DisconnectDatabase({ name, onDone }: { name: string; onDone: (s: Secrets, text: string) => void }) {
  const { storage } = useWorkspace();
  const [deleteRemote, setDeleteRemote] = useState(false);
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const secrets = await storage.disconnectDatabase(pass, { deleteRemote });
      onDone(secrets, deleteRemote ? "Disconnected, and the online copy was deleted." : "Disconnected. The online copy is still there.");
    } catch (err) {
      setResult(failure(err));
      setBusy(false);
    }
  }

  return (
    <form className="set-form" onSubmit={submit}>
      <h4>Disconnect {name}</h4>
      <fieldset>
        <legend>The copy online</legend>
        <label className={`option ${deleteRemote ? "" : "on"}`}>
          <input type="radio" name="remote" checked={!deleteRemote} onChange={() => setDeleteRemote(false)} />
          <span className="lib-text">
            <strong>Keep it</strong>
            <span className="muted">Other devices go on using it, and you can connect again later.</span>
          </span>
        </label>
        <label className={`option ${deleteRemote ? "on" : ""}`}>
          <input type="radio" name="remote" checked={deleteRemote} onChange={() => setDeleteRemote(true)} />
          <span className="lib-text">
            <strong>Delete it</strong>
            <span className="muted">Chats, reports and your prompts stay in this browser. This can’t be undone.</span>
          </span>
        </label>
      </fieldset>
      <Field secret label="Your passphrase" value={pass} onChange={setPass} autoComplete="current-password" />
      <button className={deleteRemote ? "ghost-sm danger" : "primary-sm"} disabled={busy || !pass}>
        {deleteRemote ? "Disconnect and delete the online copy" : "Disconnect"}
      </button>
      <ResultLine result={result} />
    </form>
  );
}
