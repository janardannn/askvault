"use client";

import { useState, type FormEvent } from "react";
import { CONNECT_OPENROUTER, saveKey } from "@/lib/account";
import type { Me } from "@/lib/api";
import { Icon } from "../ui/Icon";
import { ErrorText, messageOf } from "./GateFrame";

/** Two ways to give askvault a key: OpenRouter makes one for it, or the person pastes theirs. */
export function ConnectKey({ onDone, problem = null, go = (url) => location.assign(url) }: { onDone: (me: Me) => void; problem?: string | null; /** Resolves with false when the person stays. */ go?: (url: string) => unknown }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState(problem);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const me = await saveKey(key.trim());
      setKey("");
      onDone(me);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={save}>
      <p className="lead">OpenRouter gives you every model with one account, and you pay it directly. Let it make a key just for askvault: it can spend at most $10, ends after 90 days, and you can change both there.</p>
      <button
        type="button"
        className="primary"
        disabled={leaving || busy}
        onClick={async () => {
          setLeaving(true);
          if ((await go(CONNECT_OPENROUTER)) === false) setLeaving(false);
        }}
      >
        <Icon name="plug" size={18} />
        {leaving ? "Opening OpenRouter" : "Connect OpenRouter"}
      </button>
      <div className="or">or paste a key you have</div>
      <label>
        OpenRouter key
        <span className="secret-box">
          <textarea className="field secret" rows={1} value={key} onChange={(e) => setKey(e.target.value.replace(/\s+/g, ""))} placeholder="sk-or-v1-" autoComplete="off" spellCheck={false} />
          <button type="submit" className="ghost-sm" disabled={!key || busy}>
            {busy ? "Checking" : "Save key"}
          </button>
        </span>
        <span className="fineprint">Kept encrypted on the server. After this, only its last four characters are ever shown.</span>
      </label>
      <ErrorText text={error} />
    </form>
  );
}
