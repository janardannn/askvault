"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { loadModel } from "@/lib/store";
import { ConstellationField } from "../ConstellationField";
import { Gem } from "../Gem";
import { ModelSwitcher } from "../ModelSwitcher";
import { ConfirmButton, Loading } from "../ui/controls";

export type GatePhase = "loading" | "unsupported" | "setup" | "locked" | "pickFolder" | "opening";

export interface GateProps {
  phase: GatePhase;
  vaultLabel: string | null;
  error: string | null;
  busy: boolean;
  onSetup: (key: string, passphrase: string, model: string) => void;
  onUnlock: (passphrase: string) => void;
  onPickFolder: () => void;
  onRemoveKey: () => void;
}

/** Everything before the vault is open: setting up, unlocking, choosing the folder. */
export function Gate(props: GateProps) {
  const { phase, vaultLabel, error, busy } = props;
  const card = useSpotlight();
  return (
    <main className="gate">
      <div className="aurora" aria-hidden />
      <ConstellationField density={0.85} />
      <div className="gate-card glass spotlight" ref={card}>
        <div className="brand">
          <Gem />
          <div>
            <h1>askvault</h1>
            <p className="tagline">Talk to your vault. It only ever reads.</p>
          </div>
        </div>

        {phase === "loading" && <Loading label="Loading" />}
        {phase === "opening" && <Loading label={`Opening ${vaultLabel ?? "your vault"}`} />}
        {phase === "unsupported" && (
          <p className="lead">
            askvault reads your notes directly in the browser, and this browser doesn’t allow that. Open it in <strong>Chrome</strong> on a computer.
          </p>
        )}
        {phase === "setup" && <SetupForm {...props} />}
        {phase === "locked" && <UnlockForm {...props} />}
        {phase === "pickFolder" && (
          <div className="form">
            <p className="lead">
              {vaultLabel ? (
                <>
                  Choose <strong>{vaultLabel}</strong> again to continue. Chrome needs you to confirm that askvault may read it. You can also pick another folder.
                </>
              ) : (
                "Choose the folder that holds your notes. askvault can only read it."
              )}
            </p>
            <ErrorText text={error} />
            <button type="button" className="primary" onClick={props.onPickFolder} disabled={busy}>
              {busy ? "Opening" : "Choose vault folder"}
            </button>
          </div>
        )}
      </div>
    </main>
  );
}

const ErrorText = ({ text }: { text: string | null }) =>
  text ? (
    <p className="error" role="alert">
      {text}
    </p>
  ) : null;

function SetupForm({ error, busy, onSetup }: GateProps) {
  const [key, setKey] = useState("");
  const [pass, setPass] = useState("");
  const [model, setModel] = useState(loadModel);
  const [missing, setMissing] = useState<string | null>(null);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!key.trim()) return setMissing("Enter your OpenRouter API key.");
    if (pass.length < 6) return setMissing("Use a passphrase of at least 6 characters.");
    setMissing(null);
    onSetup(key.trim(), pass, model);
  }

  return (
    <form className="form" onSubmit={submit}>
      <p className="lead">
        There is no askvault server. Your key is encrypted in this browser, and the parts of your notes needed for an answer go through OpenRouter to a company that runs the model you choose.
      </p>
      <label>
        OpenRouter API key
        <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-or-v1-" autoComplete="off" />
      </label>
      <label>
        Passphrase
        <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" aria-describedby="pass-hint" />
        <span id="pass-hint" className="fineprint">
          Encrypts your key on this device. You’ll enter it to unlock, and it can’t be recovered.
        </span>
      </label>
      <div className="form-field">
        <span>Model</span>
        <ModelSwitcher value={model} onChange={setModel} block />
      </div>
      <ErrorText text={missing ?? error} />
      <button className="primary" type="submit" disabled={busy}>
        {busy ? "Opening the folder picker" : "Choose vault folder and continue"}
      </button>
      <p className="fineprint">
        Chrome will ask you to pick your Obsidian folder and allow <strong>read-only</strong> access.
      </p>
    </form>
  );
}

function UnlockForm({ error, busy, onUnlock, onRemoveKey }: GateProps) {
  const [pass, setPass] = useState("");
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        onUnlock(pass);
      }}
    >
      <p className="lead">Welcome back. Enter your passphrase to unlock your key.</p>
      <label>
        Passphrase
        <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoFocus autoComplete="current-password" />
      </label>
      <ErrorText text={error} />
      <button className="primary" type="submit" disabled={busy || !pass}>
        {busy ? "Unlocking" : "Unlock"}
      </button>
      <ConfirmButton className="ghost" confirm="Yes, remove the key. My chats and settings stay" onConfirm={onRemoveKey}>
        Forgot it? Remove my key and enter it again
      </ConfirmButton>
    </form>
  );
}

/** A soft glow that follows the pointer across the card. */
function useSpotlight() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const card = ref.current;
    if (!card || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      frame ||= requestAnimationFrame(() => {
        const r = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${e.clientX - r.left}px`);
        card.style.setProperty("--my", `${e.clientY - r.top}px`);
        frame = 0;
      });
    };
    card.addEventListener("pointermove", onMove);
    return () => {
      card.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
    };
  }, []);
  return ref;
}
