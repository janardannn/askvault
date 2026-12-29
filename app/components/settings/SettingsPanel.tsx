"use client";

import { useEffect, useRef } from "react";
import { useAccount } from "@/lib/use-account";
import { useActions, type SettingsSection } from "@/lib/use-actions";
import type { CtxUsage } from "@/lib/usage";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { AccountSection } from "./AccountSection";
import { AdvancedSection } from "./AdvancedSection";
import { AssistantSection } from "./AssistantSection";
import { ChatFiles } from "./ChatFiles";
import { CopyRows } from "./CopyRows";
import { DatabaseSection } from "./DatabaseSection";
import { KeySection } from "./KeySection";
import { MemorySection } from "./MemorySection";
import { ModelsSection } from "./ModelsSection";
import { NewChatsSection } from "./NewChatsSection";
import { PassphraseSection } from "./PassphraseSection";
import { PromptsSection } from "./PromptsSection";
import { SearchSection } from "./SearchSection";
import { sectionsFor } from "./sections";
import { UnsavedContext } from "./unsaved";
import { UsageSection } from "./UsageSection";
import { VaultSection } from "./VaultSection";

export interface SettingsProps {
  section: SettingsSection;
  /** Set while something is being written. Says whether to stay, and shows why. */
  unsaved: React.RefObject<(() => boolean) | null>;
  onClose: () => void;
  /** There is a new key, so what a rejected one had stopped can go on. */
  onKey: () => void;
  modelPref: string;
  /** The choice that counts in the chat in front: its own, or the one above. */
  chatPref: string;
  onModel: (m: string) => void;
  onAllow: () => Promise<boolean>;
  usage: CtxUsage;
  /** Chats were added from a file. */
  onSaved: () => Promise<void>;
}

export function SettingsPanel(props: SettingsProps) {
  const { section, unsaved } = props;
  const leave = (go: () => void) => void (unsaved.current?.() || go());
  const onClose = () => leave(props.onClose);
  const { openSettings, openAbout } = useActions();
  const { owner } = useAccount().me;
  useEffect(() => {
    const tab = document.querySelector<HTMLElement>(".settings-nav [aria-current]");
    // on a narrow screen the sections are in a row that is wider than the window
    tab?.scrollIntoView?.({ block: "nearest", inline: "center" });
    // a link inside one section can open another, and takes the focused element with it
    if (document.activeElement === document.body) tab?.focus();
  }, [section]);
  return (
    <Dialog label="Settings" className="settings" onClose={onClose}>
      <nav className="settings-nav" aria-label="Settings sections">
        <h2>Settings</h2>
        {sectionsFor(owner).map((s) => (
          <button key={s.id} type="button" aria-current={s.id === section ? "page" : undefined} onClick={() => (s.id === section ? undefined : leave(() => openSettings(s.id)))}>
            <Icon name={s.icon} size={15} />
            {s.label}
          </button>
        ))}
        <button type="button" className="settings-about" onClick={() => leave(openAbout)}>
          <Icon name="info" size={15} />
          About
        </button>
      </nav>
      <div className="settings-body" key={section}>
        {section === "account" && <AccountSection />}
        {section === "key" && <KeySection onKey={props.onKey} />}
        {section === "starts" && <NewChatsSection {...props} />}
        {section === "models" && <ModelsSection {...props} />}
        {section === "vault" && <VaultSection />}
        {section === "search" && <SearchSection {...props} />}
        {section === "storage" && (
          <DatabaseSection>
            <ChatFiles onSaved={props.onSaved} />
          </DatabaseSection>
        )}
        {section === "assistant" && <AssistantSection usage={props.usage} />}
        {section === "memory" && <MemorySection chatPref={props.chatPref} />}
        {section === "passphrase" && (
          <PassphraseSection>
            <CopyRows />
          </PassphraseSection>
        )}
        {section === "prompts" && (
          <UnsavedContext.Provider value={unsaved}>
            <PromptsSection />
          </UnsavedContext.Provider>
        )}
        {section === "advanced" && <AdvancedSection chatPref={props.chatPref} />}
        {section === "usage" && owner && <UsageSection />}
      </div>
    </Dialog>
  );
}
