"use client";

import { useEffect, useState } from "react";
import { ago, plural, shortDate } from "@/app/lib/format";
import type { FolderSource } from "@/lib/folder";
import { savedCopies } from "@/lib/saved-copy";
import { useMemory, useSafeState } from "@/lib/use-memory";
import type { KnownVault } from "@/lib/vaults";
import { Loading } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { ChooseFolder } from "./ChooseFolder";
import { ErrorText, GateBrand } from "./GateFrame";
import { PassphraseForm } from "./Passphrase";

export interface OpenNotesProps {
  /** Every vault the person has opened, on any computer. */
  known: KnownVault[];
  /** The folder of the last time, when only a click is missing. */
  last: string | null;
  busy: boolean;
  error: string | null;
  onFolder: (source: FolderSource) => Promise<void>;
  /** Opens the folder of the last time. */
  onLast: () => void;
  onCopy: (vaultId: string, key: CryptoKey) => void;
  onWithout: () => void;
  onSignOut: () => void;
  /** askvault is open behind this. */
  isOpen: boolean;
}

/** For everybody who is set up: which notes to open, or none. */
export function OpenNotes({ known, last, busy, error, onFolder, onLast, onCopy, onWithout, onSignOut, isOpen }: OpenNotesProps) {
  const { remote } = useMemory();
  const safe = useSafeState();
  const [copies, setCopies] = useState<{ vaultId: string; at: number }[]>([]);
  const [wanted, setWanted] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (remote) savedCopies(remote).then((all) => live && setCopies(all), () => {});
    return () => void (live = false);
  }, [remote]);
  const nameOf = (id: string) => known.find((v) => v.id === id)?.name ?? "Your notes";
  const use = (vaultId: string) => (safe.is === "open" ? onCopy(vaultId, safe.key) : setWanted(vaultId));

  if (wanted)
    return (
      <>
        <GateBrand>Open the saved copy of {nameOf(wanted)}</GateBrand>
        <UnlockCopy onOpen={(key) => onCopy(wanted, key)}>
          <button type="button" className="ghost" onClick={() => setWanted(null)}>
            Back
          </button>
        </UnlockCopy>
        <ErrorText text={error} />
      </>
    );
  return (
    <>
      <div className="setup-head">
        <GateBrand>{isOpen ? "Open other notes" : "Welcome back"}</GateBrand>
        {!isOpen && (
          <button type="button" className="text-btn" onClick={onSignOut}>
            Sign out
          </button>
        )}
      </div>
      {last && (
        <div className="form">
          <button type="button" className="primary" disabled={busy} onClick={onLast}>
            <Icon name="folder" size={18} />
            {busy ? "Opening" : `Open ${last}`}
          </button>
          <p className="fineprint">Your browser may ask whether askvault can read the folder. It can only read it, never change it.</p>
          <div className="or">or</div>
        </div>
      )}
      <ChooseFolder onFolder={onFolder} busy={busy} error={error} />
      <ul className="other-ways">
        {copies.map((c) => (
          <li key={c.vaultId}>
            <button type="button" className="list-row" disabled={busy} onClick={() => use(c.vaultId)}>
              <Icon name="lock" />
              <span className="list-main">
                Use the saved copy of {nameOf(c.vaultId)}
                <small>From {ago(c.at)}, opened with your passphrase</small>
              </span>
              <Icon name="right" size={13} />
            </button>
          </li>
        ))}
        <li>
          <button type="button" className="list-row" disabled={busy} onClick={onWithout}>
            <Icon name="chat" />
            <span className="list-main">
              Go on without notes
              <small>Your chats, reports and memory are there. The model can’t read your notes.</small>
            </span>
            <Icon name="right" size={13} />
          </button>
        </li>
      </ul>
    </>
  );
}

function UnlockCopy({ onOpen, children }: { onOpen: (key: CryptoKey) => void; children: React.ReactNode }) {
  const { safe, problem, tryAgain } = useMemory();
  const state = useSafeState();
  if (problem)
    return (
      <div className="form">
        <ErrorText text={problem} />
        <div className="setup-row">
          {children}
          <button type="button" className="primary" onClick={tryAgain}>
            Try again
          </button>
        </div>
      </div>
    );
  if (!safe || state.is === "unknown")
    return (
      <div className="form">
        <Loading label="Looking for your passphrase" />
        {children}
      </div>
    );
  if (state.is === "none")
    return (
      <div className="form">
        <p className="lead">There is no passphrase any more, so this copy can’t be opened. Save a new one from the browser that has the folder.</p>
        {children}
      </div>
    );
  return (
    <>
      <p className="lead">It is locked with your passphrase. It is unlocked here in this browser, and kept in memory only.</p>
      <PassphraseForm safe={safe} mode="open" onDone={() => safe.state.is === "open" && onOpen(safe.state.key)}>
        {children}
      </PassphraseForm>
    </>
  );
}

/** A folder can be a vault that is known already, under another name or on another computer. */
export function WhichVault({ name, maybe, onChoose }: { name: string; maybe: KnownVault[]; onChoose: (vault: KnownVault | null) => void }) {
  return (
    <>
      <GateBrand>Is {name} one of these?</GateBrand>
      <p className="lead">If it is, its chats, its folders to leave out and its search by meaning belong together. If you aren’t sure, choose the last one. Then everything that you leave out anywhere is left out here too.</p>
      <ul className="other-ways">
        {maybe.map((v) => (
          <li key={v.id}>
            <button type="button" className="list-row" onClick={() => onChoose(v)}>
              <Icon name="folder" />
              <span className="list-main">
                {v.name}
                <small>
                  {plural(v.notes, "note")}, last opened {shortDate(v.openedAt)}
                </small>
              </span>
              <Icon name="right" size={13} />
            </button>
          </li>
        ))}
        <li>
          <button type="button" className="list-row" onClick={() => onChoose(null)}>
            <Icon name="plus" />
            <span className="list-main">No, it is another vault</span>
            <Icon name="right" size={13} />
          </button>
        </li>
      </ul>
    </>
  );
}
