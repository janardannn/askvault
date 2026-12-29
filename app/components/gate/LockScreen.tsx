"use client";

import { useMemo, useState } from "react";
import { useSettings } from "@/lib/settings";
import { MemoryContext, useMemory, useSafeState } from "@/lib/use-memory";
import { Loading } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { GateFrame } from "./GateFrame";
import { PassphraseForm } from "./Passphrase";

/**
 * Asks for the passphrase before the app is used, so that the memory is there
 * from the first question on. The app is behind it already: notes open
 * meanwhile, and an answer that is being written goes on after "Lock now".
 */
export function LockScreen({ onSignOut, children }: { onSignOut: () => void; children: React.ReactNode }) {
  const held = useMemory();
  const state = useSafeState();
  const { ready, memory } = useSettings();
  const [skipped, setSkipped] = useState(false);
  const [wasOpen, setWasOpen] = useState(false);
  // locking it again is a reason to ask again
  if (wasOpen !== (state.is === "open")) {
    setWasOpen(state.is === "open");
    if (state.is === "open") setSkipped(false);
  }
  const isUsed = ready && (memory.use || memory.learn);
  const isLooking = state.is === "unknown" && !held.problem;
  const isShown = isUsed && !skipped && (state.is === "closed" || isLooking);
  const context = useMemo(() => ({ ...held, unlock: () => setSkipped(false) }), [held]);
  const without = (
    <button type="button" className="text-btn" onClick={() => setSkipped(true)}>
      Continue without memory
    </button>
  );
  return (
    <MemoryContext.Provider value={context}>
      {isShown && (
        <div className="lock-screen">
          <GateFrame active={isLooking}>
            {isLooking ? (
              <>
                <Loading label="Opening askvault" />
                {/* the database can take its time to say no */}
                <div className="lock-foot">{without}</div>
              </>
            ) : (
              <>
                <div className="lock-head">
                  <span className="tile tone-memory">
                    <Icon name="lock" size={22} />
                  </span>
                  <h1>Unlock askvault</h1>
                  <p className="lead">Enter your passphrase to open your memory. It is then on in all your chats.</p>
                </div>
                <PassphraseForm safe={held.safe!} mode="open" />
                <div className="lock-foot">
                  {without}
                  <button type="button" className="text-btn" onClick={onSignOut}>
                    Sign out
                  </button>
                </div>
                <p className="fineprint">Without it your chats work, but nothing is remembered. If you forgot the passphrase, you can start over in Settings, Passphrase.</p>
              </>
            )}
          </GateFrame>
        </div>
      )}
      <div className="behind-lock" inert={isShown}>
        {children}
      </div>
    </MemoryContext.Provider>
  );
}
