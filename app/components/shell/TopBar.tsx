"use client";

import type { ChatInfo } from "../chat/ChatView";
import { count, finely, plural } from "@/app/lib/format";
import { describeStatus, settingsForStatus } from "@/app/lib/status-text";
import { usePrices } from "@/lib/settings";
import { useActions } from "@/lib/use-actions";
import { useAccount } from "@/lib/use-account";
import { useMemory, useSafeState } from "@/lib/use-memory";
import { useVault } from "@/lib/use-vault";
import { useInstead } from "@/lib/use-workspace";
import { ContextRing } from "../ContextRing";
import { Gem } from "../Gem";
import { EffortSwitcher, type EffortProps } from "../EffortSwitcher";
import { ModelSwitcher, type ChatChoice } from "../ModelSwitcher";
import { Icon, IconButton } from "../ui/Icon";

export function TopBar({
  info,
  pref,
  onPref,
  chat,
  effort,
  sidebarOpen,
  onSidebar,
  panelOpen,
  onPanel,
  onMenu,
}: {
  info: ChatInfo;
  pref: string;
  onPref: (model: string) => void;
  chat: ChatChoice;
  /** Null where it has no effect. */
  effort: Omit<EffortProps, "started"> | null;
  sidebarOpen: boolean;
  onSidebar: () => void;
  panelOpen: boolean;
  onPanel: () => void;
  onMenu: () => void;
}) {
  const { openSettings, newChat } = useActions();
  const prices = usePrices();
  return (
    <header className="topbar">
      <div className="topbar-group topbar-start">
        <IconButton icon="sidebar" label={sidebarOpen ? "Hide sidebar" : "Show sidebar"} aria-expanded={sidebarOpen} onClick={onSidebar} />
        <button type="button" className="brand-sm" title="Start page" onClick={newChat}>
          <Gem size={22} />
          <span>askvault</span>
        </button>
        <VaultStatus />
      </div>
      <div className="topbar-group topbar-end">
        <button type="button" className="menu-btn" onClick={onMenu} aria-label="Search and commands" title="Search and commands">
          <Icon name="search" size={15} />
          <span className="menu-btn-text">Go to</span>
          <kbd>{/Mac/.test(navigator.userAgent) ? "⌘ K" : "Ctrl K"}</kbd>
        </button>
        <ModelSwitcher value={pref} onChange={onPref} chat={chat} />
        {effort && <EffortSwitcher {...effort} started={info.started} />}
        {prices && <Cost info={info} />}
        <ContextRing usage={info.usage} onClick={() => openSettings("assistant")} />
        <IconButton icon="sliders" label="Settings" onClick={() => openSettings("models")} />
        <Lock />
        <Person />
        <IconButton icon="panel" label={panelOpen ? "Hide side panel" : "Show side panel"} aria-expanded={panelOpen} onClick={onPanel} />
      </div>
    </header>
  );
}

/** Locks the whole app at once. */
function Lock() {
  const { safe } = useMemory();
  if (useSafeState().is !== "open") return null;
  return <IconButton icon="lock" label="Lock askvault" onClick={() => void safe!.close()} />;
}

function Person() {
  const { person } = useAccount().me;
  const { openSettings } = useActions();
  if (!person) return null;
  return (
    <button type="button" className="person" title={`${person.name}, ${person.email}`} aria-label="Account" onClick={() => openSettings("account")}>
      {[...person.name][0]?.toLocaleUpperCase() ?? "?"}
    </button>
  );
}

function VaultStatus() {
  const { label, status } = useVault();
  const { openSettings } = useActions();
  const { text, short, tone } = describeStatus(status, useInstead());
  return (
    <button type="button" className="vault-status" onClick={() => openSettings(settingsForStatus(status))} title={label ? `${label}: ${text.replace(/\.$/, "")}. askvault can only read it.` : text}>
      {label && <span className="vault-name">{label}</span>}
      <span className={`vault-text tone-${tone}`}>
        <span className="dot" aria-hidden />
        <span>{short ?? text}</span>
      </span>
    </button>
  );
}

function Cost({ info }: { info: ChatInfo }) {
  const { cost, unknown, input, output, cached, answers, reports } = info.cost;
  const partial = unknown > 0;
  const detail =
    [
      answers && `${plural(answers, "answer")}, ${count(input)} tokens in, ${count(output)} out.`,
      cached && `The provider still had ${count(cached)} of the tokens in from earlier steps, so they cost less.`,
      reports && `${plural(reports, "report")}, whose tokens aren't counted here.`,
      partial && `The cost of ${count(unknown)} isn't known.`,
    ]
      .filter(Boolean)
      .join(" ") || "Nothing spent in this chat yet";
  return (
    <span className="cost" title={detail}>
      <span className="visually-hidden">This chat has cost </span>
      {partial && cost === 0 ? "Cost unknown" : `${partial ? "at least " : ""}${finely(cost)}`}
    </span>
  );
}
