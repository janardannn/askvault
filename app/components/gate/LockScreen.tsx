"use client";

import { useState } from "react";
import { wayHere } from "@/lib/passkey";
import { useSettings } from "@/lib/settings";
import { useCanUsePasskeys, useMemory, usePasskeys, useSafeState } from "@/lib/use-memory";
import { Loading } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { ErrorText, GateFrame, messageOf } from "./GateFrame";
import { PassphraseForm } from "./Passphrase";
import { StartOver, Unlock } from "./Unlock";

interface OverProps {
  /** Whether the person signed in with Google a moment ago. */
  isSure: () => boolean;
  onSignOut: () => void;
  /** Everything that was locked is deleted. */
  onStartedOver: () => void;
}

/**
 * The passphrase is the key to the whole app: nothing of it is there before it
 * was given, and there is no way around. When it is locked again later, the app
 * stays behind this, so that an answer that is being written goes on.
 */
export function LockScreen({ children, ...over }: OverProps & { children: React.ReactNode }) {
  const { safe, problem, tryAgain } = useMemory();
  const state = useSafeState();
  const { ready } = useSettings();
  const isOpen = state.is === "open";
  const [wasOpen, setWasOpen] = useState(false);
  if (isOpen && !wasOpen) setWasOpen(true);
  const isShown = ready && !isOpen; // setting up asks for it as one of its steps
  return (
    <>
      {isShown && (
        <div className="lock-screen">
          <GateFrame active={state.is === "unknown" && !problem}>
            {state.is === "unknown" ? (
              problem ? (
                <>
                  <Head title="askvault can’t be opened right now" lead="It asks for your passphrase first, and couldn’t look up how to check it." />
                  <ErrorText text={problem} />
                  <button type="button" className="primary" onClick={tryAgain}>
                    Try again
                  </button>
                  {safe?.isDamaged && <Over {...over} />}
                </>
              ) : (
                <Loading label="Opening askvault" />
              )
            ) : state.is === "none" ? (
              <>
                <Head title="Set your passphrase" lead="askvault only opens with it. It also locks your chats, reports and memory, so that nobody else can read them." />
                <PassphraseForm safe={safe!} mode="create" />
              </>
            ) : (
              <Locked atOnce={!wasOpen} {...over} />
            )}
            <div className="lock-foot">
              <button type="button" className="text-btn" onClick={over.onSignOut}>
                Sign out
              </button>
            </div>
          </GateFrame>
        </div>
      )}
      {/* always at the same place, so that nothing starts anew when setting up is done */}
      <div className="behind-lock" inert={isShown}>
        {(!isShown || wasOpen) && children}
      </div>
    </>
  );
}

const Head = ({ title, lead }: { title: string; lead: string }) => (
  <div className="lock-head">
    <span className="tile tone-memory">
      <Icon name="lock" size={22} />
    </span>
    <h1>{title}</h1>
    <p className="lead">{lead}</p>
  </div>
);

function Locked({ atOnce, ...over }: OverProps & { /** Not after "Lock", or it would be asked for right away. */ atOnce: boolean }) {
  const safe = useMemory().safe!;
  const can = useCanUsePasskeys();
  const hasPasskey = usePasskeys(safe).length > 0 && can !== false;
  const [forgot, setForgot] = useState(false);
  return (
    <>
      <Head title="Unlock askvault" lead={hasPasskey ? `Use ${wayHere()} or your passphrase to open your chats, notes and memory.` : "Enter your passphrase to open your chats, notes and memory."} />
      <Unlock safe={safe} atOnce={atOnce} />
      <button type="button" className="text-btn lock-forgot" aria-expanded={forgot} onClick={() => setForgot(!forgot)}>
        Forgot your passphrase?
      </button>
      {forgot && <Over {...over} hasPasskey={hasPasskey} />}
    </>
  );
}

function Over({ isSure, onSignOut, onStartedOver, hasPasskey = false }: OverProps & { hasPasskey?: boolean }) {
  const safe = useMemory().safe!;
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="lock-over">
      {hasPasskey && <p>You can still open askvault with {wayHere()}, and then choose a new passphrase under Settings, Passphrase. Nothing gets lost that way.</p>}
      <p>
        {hasPasskey ? "Otherwise nobody" : "Nobody"} can recover it, or what it locks. You can start over with a new one, which deletes all your chats and reports, the memory and the saved copy of your notes for good. The notes themselves and your settings stay.
        {!isSure() && " So that nobody else does this at your browser, sign in with Google again first. Then come back here."}
      </p>
      <StartOver safe={safe} isSure={isSure} onSignIn={onSignOut} onDone={onStartedOver} onProblem={(err) => setError(messageOf(err))} />
      <ErrorText text={error} />
    </div>
  );
}
