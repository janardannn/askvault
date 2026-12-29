"use client";

import { useEffect, useState } from "react";
import type { Report } from "@/lib/analysis/types";
import type { StoredChat } from "@/lib/chats";
import { AWAY } from "@/lib/hidden";
import { useMemory, useSafeState } from "@/lib/use-memory";
import { PassphraseForm } from "../gate/Passphrase";
import { Unlock } from "../gate/Unlock";
import { Dialog } from "../ui/Dialog";
import { Icon, IconButton } from "../ui/Icon";

/** The folder for chats that are kept out of sight, as the sidebar knows it. */
export interface HiddenFolder {
  isOpen: boolean;
  chats: StoredChat[];
  reports: Report[];
  /** Asks who is there first. */
  onOpen: () => void;
  onClose: () => void;
  /** Starts a chat that is hidden from the beginning. */
  onNew: () => void;
  onHide: (id: string, hidden: boolean) => void;
  /** Changes whenever a chat was just moved here. */
  moved: number;
}

/** Whether the folder is open. It closes with the app, and when nobody looked at the page for a while. */
export function useFolder(): [isOpen: boolean, set: (open: boolean) => void] {
  const isUnlocked = useSafeState().is === "open";
  const [isOpen, set] = useState(false);
  if (isOpen && !isUnlocked) set(false);
  useEffect(() => {
    if (!isOpen) return;
    let left = document.visibilityState === "hidden" ? Date.now() : 0;
    const onSeen = () => {
      if (document.visibilityState === "hidden") left = Date.now();
      else if (left && Date.now() - left >= AWAY) set(false);
    };
    document.addEventListener("visibilitychange", onSeen);
    return () => document.removeEventListener("visibilitychange", onSeen);
  }, [isOpen]);
  return [isOpen && isUnlocked, set];
}

/** Makes sure who is there, also when askvault is open already. */
export function OpenHidden({ onOpen, onClose }: { onOpen: () => void; onClose: () => void }) {
  const { safe } = useMemory();
  const state = useSafeState();
  if (!safe) return null;
  return (
    <Dialog label="Open hidden chats" className="hidden-dialog" onClose={onClose}>
      <h2>Hidden chats</h2>
      <p className="set-lead">{state.is === "none" ? "They open with a passphrase, and you haven’t set one yet." : "Show that it’s you to open them."}</p>
      {state.is === "none" ? <PassphraseForm safe={safe} mode="create" onDone={onOpen} /> : <Unlock safe={safe} prove atOnce onDone={onOpen} />}
    </Dialog>
  );
}

/** At the end of the list. It is always there, so it doesn't tell whether there is anything in it. */
export function FolderRow({ moved, onOpen }: { moved: number; onOpen: () => void }) {
  const [isNew, setNew] = useState(false);
  useEffect(() => {
    if (!moved || Date.now() - moved > 1_000) return;
    setNew(true);
    const timer = setTimeout(() => setNew(false), 5_000);
    return () => clearTimeout(timer);
  }, [moved]);
  return (
    <div className={`lib-row side-hidden ${isNew ? "active" : ""}`}>
      <button type="button" className="lib-open" onClick={onOpen}>
        <Icon name="hide" size={15} />
        <span className="lib-text">
          <span className="lib-title">Hidden</span>
          {isNew && (
            <span className="lib-meta" role="status">
              Your chat is in here now
            </span>
          )}
        </span>
      </button>
    </div>
  );
}

export const FolderHead = ({ onClose, onNew }: Pick<HiddenFolder, "onClose" | "onNew">) => (
  <div className="folder-head">
    <button type="button" className="text-btn" title="Closes the folder, and the hidden chat that is open" onClick={onClose}>
      <Icon name="left" size={13} />
      All chats
    </button>
    <strong>Hidden</strong>
    <IconButton icon="plus" size={14} label="New hidden chat" onClick={onNew} />
  </div>
);
