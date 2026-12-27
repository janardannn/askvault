"use client";

import { useEffect } from "react";
import type { Secrets } from "@/lib/secrets";
import { useActions, type SettingsSection } from "@/lib/use-actions";
import type { CtxUsage } from "@/lib/usage";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { AdvancedSection } from "./AdvancedSection";
import { AssistantSection } from "./AssistantSection";
import { KeySection } from "./KeySection";
import { ModelsSection } from "./ModelsSection";
import { ResetSection } from "./ResetSection";
import { SearchSection } from "./SearchSection";
import { SECTIONS } from "./sections";
import { StorageSection } from "./StorageSection";
import { VaultSection } from "./VaultSection";

export interface SettingsProps {
  section: SettingsSection;
  onClose: () => void;
  secrets: Secrets;
  onSecrets: (s: Secrets) => void;
  modelPref: string;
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
  const { section, onClose } = props;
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
          <button key={s.id} type="button" aria-current={s.id === section ? "page" : undefined} onClick={() => openSettings(s.id)}>
            <Icon name={s.icon} size={15} />
            {s.label}
          </button>
        ))}
        <button type="button" className="settings-about" onClick={openAbout}>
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
        {section === "advanced" && <AdvancedSection modelPref={props.modelPref} />}
        {section === "reset" && <ResetSection {...props} />}
      </div>
    </Dialog>
  );
}
