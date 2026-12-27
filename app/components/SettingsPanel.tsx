"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { AgentConfig } from "@/lib/agent-config";
import {
  changePassphrase,
  checkKey,
  updateSecrets,
  WrongPassphrase,
  type Secrets,
} from "@/lib/secrets";
import { saveSettings, useSettings } from "@/lib/settings";
import type { CtxUsage } from "@/lib/usage";
import { AgentSettings } from "./AgentSettings";
import { ModelSwitcher } from "./ModelSwitcher";

export type SettingsSection = "key" | "models" | "vault" | "assistant" | "reset";

const SECTIONS: { id: SettingsSection; label: string }[] = [
  { id: "key", label: "Key" },
  { id: "models", label: "Models" },
  { id: "vault", label: "Vault" },
  { id: "assistant", label: "Assistant" },
  { id: "reset", label: "Reset" },
];

export interface SettingsProps {
  section: SettingsSection;
  onSection: (s: SettingsSection) => void;
  onClose: () => void;
  secrets: Secrets;
  onSecrets: (s: Secrets) => void;
  modelPref: string;
  onModel: (m: string) => void;
  vaultLabel: string;
  onChangeVault: () => void;
  agentConfig: AgentConfig;
  onAgentConfig: (c: AgentConfig) => void;
  usage: CtxUsage;
  onRemoveKey: () => void;
  onRemoveAll: () => Promise<void>;
}

export function SettingsPanel(props: SettingsProps) {
  const { section, onSection, onClose } = props;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="history-backdrop" onClick={onClose}>
      <div
        className="settings-panel"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Settings"
      >
        <button className="about-close" onClick={onClose} title="Close" aria-label="Close">
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
        <nav className="settings-nav" aria-label="Settings sections">
          <h2>Settings</h2>
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              className={s.id === section ? "on" : ""}
              aria-current={s.id === section ? "page" : undefined}
              onClick={() => onSection(s.id)}
            >
              {s.label}
            </button>
          ))}
        </nav>
        <div className="settings-body" key={section}>
          {section === "key" && <KeySection {...props} />}
          {section === "models" && <ModelsSection {...props} />}
          {section === "vault" && <VaultSection {...props} />}
          {section === "assistant" && (
            <AgentSettings
              usage={props.usage}
              config={props.agentConfig}
              onChange={props.onAgentConfig}
            />
          )}
          {section === "reset" && <ResetSection {...props} />}
        </div>
      </div>
    </div>
  );
}

// ---- shared pieces ---------------------------------------------------------

export type Result = { ok: boolean; text: string } | null;

export function ResultLine({ result }: { result: Result }) {
  if (!result) return null;
  return (
    <p className={`set-result ${result.ok ? "ok" : "bad"}`} role="status">
      {result.text}
    </p>
  );
}

export function Row({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-row-text">
        <strong>{title}</strong>
        {hint && <span>{hint}</span>}
      </div>
      {children}
    </div>
  );
}

export function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`set-toggle ${on ? "on" : ""}`}
      onClick={() => onChange(!on)}
    >
      <span />
    </button>
  );
}

export function Secret(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete?: string;
  placeholder?: string;
}) {
  return (
    <label>
      {props.label}
      <input
        type="password"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        autoComplete={props.autoComplete ?? "off"}
        placeholder={props.placeholder}
      />
    </label>
  );
}

export const failure = (err: unknown): Result => ({
  ok: false,
  text:
    err instanceof WrongPassphrase
      ? "That passphrase isn't right. Nothing was changed."
      : err instanceof Error
        ? err.message
        : "Something went wrong. Nothing was changed.",
});

// ---- sections --------------------------------------------------------------

function KeySection({ secrets, onSecrets }: SettingsProps) {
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
    if (next.length < 6)
      return setPassResult({ ok: false, text: "Use at least 6 characters." });
    setBusy(true);
    setPassResult(null);
    try {
      await changePassphrase(current, next);
      setCurrent("");
      setNext("");
      setPassResult({ ok: true, text: "Passphrase changed. Use the new one next time." });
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
        <button className="ghost-sm" onClick={testKey} disabled={busy}>
          Test key
        </button>
      </Row>
      <ResultLine result={test} />

      <form className="set-form" onSubmit={replaceKey}>
        <h4>Replace the key</h4>
        <Secret label="New key" value={newKey} onChange={setNewKey} placeholder="sk-or-v1-…" />
        <Secret label="Your passphrase" value={keyPass} onChange={setKeyPass} autoComplete="current-password" />
        <button className="primary-sm" disabled={busy || !newKey.trim() || !keyPass}>
          Save new key
        </button>
        <ResultLine result={keyResult} />
      </form>

      <form className="set-form" onSubmit={replacePass}>
        <h4>Change the passphrase</h4>
        <Secret label="Current passphrase" value={current} onChange={setCurrent} autoComplete="current-password" />
        <Secret label="New passphrase" value={next} onChange={setNext} autoComplete="new-password" />
        <button className="primary-sm" disabled={busy || !current || !next}>
          Change passphrase
        </button>
        <ResultLine result={passResult} />
      </form>
    </>
  );
}

function ModelsSection({ modelPref, onModel }: SettingsProps) {
  const { allowTraining } = useSettings();
  return (
    <>
      <h3>Models</h3>
      <div className="set-block">
        <strong>Model for answers</strong>
        <ModelSwitcher value={modelPref} onChange={onModel} block />
      </div>
      <Row
        title="Allow providers that may train on my notes"
        hint="Off is safer. Some free models only work with this on."
      >
        <Toggle
          on={allowTraining}
          label="Allow providers that may train on my notes"
          onChange={(on) => saveSettings({ allowTraining: on })}
        />
      </Row>
    </>
  );
}

function VaultSection({ vaultLabel, onChangeVault }: SettingsProps) {
  return (
    <>
      <h3>Vault</h3>
      <Row title={vaultLabel} hint="askvault can only read this folder. It has no way to change your notes.">
        <button className="ghost-sm" onClick={onChangeVault}>
          Change folder
        </button>
      </Row>
    </>
  );
}

function ResetSection({ onRemoveKey, onRemoveAll }: SettingsProps) {
  const [confirm, setConfirm] = useState<"key" | "all" | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <h3>Reset</h3>
      <Row title="Remove my key" hint="Chats, reports and settings stay. You'll need the key again to continue.">
        <button
          className={`ghost-sm ${confirm === "key" ? "danger" : ""}`}
          onClick={() => (confirm === "key" ? onRemoveKey() : setConfirm("key"))}
        >
          {confirm === "key" ? "Yes, remove it" : "Remove key"}
        </button>
      </Row>
      <Row
        title="Remove everything from this browser"
        hint="Deletes your key, chats, reports, settings and search index here. This can't be undone. Your notes are not touched."
      >
        <button
          className={`ghost-sm ${confirm === "all" ? "danger" : ""}`}
          disabled={busy}
          onClick={async () => {
            if (confirm !== "all") return setConfirm("all");
            setBusy(true);
            await onRemoveAll();
          }}
        >
          {confirm === "all" ? "Yes, delete it all" : "Remove everything"}
        </button>
      </Row>
    </>
  );
}
