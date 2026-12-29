"use client";

import { useEffect, useRef } from "react";
import type { Secrets } from "@/lib/secrets";
import { useActions, type SettingsSection } from "@/lib/use-actions";
import type { CtxUsage } from "@/lib/usage";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { AdvancedSection } from "./AdvancedSection";
import { AssistantSection } from "./AssistantSection";
import { KeySection } from "./KeySection";
import { MemorySection } from "./MemorySection";
import { ModelsSection } from "./ModelsSection";
import { PassphraseSection } from "./PassphraseSection";
import { PromptsSection } from "./PromptsSection";
import { ResetSection } from "./ResetSection";
import { SearchSection } from "./SearchSection";
import { SECTIONS } from "./sections";
import { StorageSection } from "./StorageSection";
import { UnsavedContext } from "./unsaved";
import { VaultSection } from "./VaultSection";

export interface SettingsProps {
  section: SettingsSection;
  /** Set while something is being written. Says whether to stay, and shows why. */
  unsaved: React.RefObject<(() => boolean) | null>;
  onClose: () => void;
  secrets: Secrets;
  onSecrets: (s: Secrets) => void;
  modelPref: string;
  /** The choice that counts in the chat in front: its own, or the one above. */
  chatPref: string;
  onModel: (m: string) => void;
  onAllow: () => Promise<boolean>;
  onChangeVault: () => Promise<void>;
  usage: CtxUsage;
  /** Chats were added from a file. */
  onSaved: () => Promise<void>;
  onRemoveKey: () => void;
  onRemoveAll: () => Promise<void>;
}

export function SettingsPanel(props: SettingsProps) {
  const { section, unsaved } = props;
  const leave = (go: () => void) => void (unsaved.current?.() || go());
  const onClose = () => leave(props.onClose);
  const { openSettings, openAbout } = useActions();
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
        {SECTIONS.map((s) => (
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
        {section === "key" && <KeySection {...props} />}
        {section === "models" && <ModelsSection {...props} />}
        {section === "vault" && <VaultSection {...props} />}
        {section === "search" && <SearchSection {...props} />}
        {section === "storage" && <StorageSection {...props} />}
        {section === "assistant" && <AssistantSection usage={props.usage} />}
        {section === "memory" && <MemorySection chatPref={props.chatPref} />}
        {section === "passphrase" && <PassphraseSection />}
        {section === "prompts" && (
          <UnsavedContext.Provider value={unsaved}>
            <PromptsSection />
          </UnsavedContext.Provider>
        )}
        {section === "advanced" && <AdvancedSection chatPref={props.chatPref} />}
        {section === "reset" && <ResetSection {...props} />}
      </div>
    </Dialog>
  );
}
