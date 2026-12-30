"use client";

import { useState } from "react";
import { signIn } from "@/lib/account";
import { Icon, type IconName } from "../ui/Icon";
import { ErrorText, GateBrand, messageOf } from "./GateFrame";

const PROMISES: { icon: IconName; tone: string; title: string; text: string }[] = [
  { icon: "note", tone: "note", title: "Your notes stay with you", text: "askvault reads them in this browser. No note file is ever uploaded." },
  { icon: "database", tone: "chat", title: "Your chats, in your own database", text: "Locked with your passphrase before they leave this browser, and saved in a database that belongs to you." },
  { icon: "globe", tone: "web", title: "Only what an answer needs", text: "Those parts go through the askvault server and OpenRouter to the model you choose." },
];

/** The first screen for everyone who isn't signed in. */
export function SignIn({ open, problem = null, go = (url) => location.assign(url) }: { open: boolean; problem?: string | null; go?: (url: string) => void }) {
  const [short, setShort] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(problem);

  async function enter() {
    setBusy(true);
    setError(null);
    try {
      go(await signIn({ short }));
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <>
      <GateBrand />
      <ul className="promises">
        {PROMISES.map((p) => (
          <li key={p.title} className={`tone-${p.tone}`}>
            <span className="tile">
              <Icon name={p.icon} size={20} />
            </span>
            <span>
              <strong>{p.title}</strong>
              <small>{p.text}</small>
            </span>
          </li>
        ))}
      </ul>
      <div className="form">
        <ErrorText text={error} />
        <button type="button" className="primary google" onClick={() => void enter()} disabled={busy}>
          <GoogleMark />
          {busy ? "Opening Google" : "Continue with Google"}
        </button>
        <label className="check-line">
          <input type="checkbox" checked={short} onChange={(e) => setShort(e.target.checked)} />
          This isn’t my own computer. Sign me out when the browser closes.
        </label>
        <p className="fineprint">
          askvault gets your name and email address from Google, nothing else. {!open && "New accounts are closed at the moment. "}
          <a href="/about">What it can and can’t see</a>
        </p>
      </div>
    </>
  );
}

/** Google asks for its own mark, in its own colours, on this button. */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" />
      <path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.59A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" />
    </svg>
  );
}

/** For whoever runs the site: what still has to be set on the server. */
export function NotSetUp({ missing }: { missing: string[] }) {
  return (
    <>
      <GateBrand>Almost there</GateBrand>
      <div className="form">
        <p className="lead">This askvault isn’t set up yet, so nobody can sign in. These values are missing in the settings of its server:</p>
        <ul className="missing">
          {missing.map((name) => (
            <li key={name}>
              <code>{name}</code>
            </li>
          ))}
        </ul>
        <p className="fineprint">Set them, then publish the site again. The README says where each one comes from.</p>
      </div>
    </>
  );
}
