"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { loadModel } from "@/lib/settings";
import { ConstellationField } from "../ConstellationField";
import { Gem } from "../Gem";
import { ModelSwitcher } from "../ModelSwitcher";
import { Loading } from "../ui/controls";

/** "away" is when what is saved couldn't be loaded. */
export type GatePhase = "loading" | "unsupported" | "away" | "setup" | "pickFolder" | "opening";

export interface GateProps {
  phase: GatePhase;
  vaultLabel: string | null;
  error: string | null;
  busy: boolean;
  onRetry: () => void;
  onSetup: (key: string, model: string) => void;
  onPickFolder: () => void;
}

/** Everything before the vault is open. A stand-in until signing in and setting up have their own screens. */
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
        {phase === "away" && (
          <div className="form">
            <p className="lead">Your chats and settings couldn’t be loaded, so no folder was opened.</p>
            <ErrorText text={error} />
            <button type="button" className="primary" onClick={props.onRetry} disabled={busy}>
              Try again
            </button>
          </div>
        )}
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
  const [model, setModel] = useState(loadModel);
  const [missing, setMissing] = useState<string | null>(null);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!key.trim()) return setMissing("Enter your OpenRouter API key.");
    setMissing(null);
    onSetup(key.trim(), model);
  }

  return (
    <form className="form" onSubmit={submit}>
      <p className="lead">
        Your notes stay on this computer. The parts of them needed for an answer go through OpenRouter to a company that runs the model you choose.
      </p>
      <label>
        OpenRouter API key
        <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-or-v1-" autoComplete="off" />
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
