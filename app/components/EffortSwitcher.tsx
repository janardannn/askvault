"use client";

import { useRef, useState } from "react";
import { findModel, labelFor } from "@/lib/catalog";
import { EFFORT_NAMES, effortFor, levelsOf, type EffortChoice } from "@/lib/effort";
import type { Effort } from "@/lib/models";
import { useLayer } from "@/lib/use-layer";
import { Icon } from "./ui/Icon";

const ABOUT: Record<Effort, string> = {
  none: "Answers right away",
  minimal: "Hardly thinks first",
  low: "Thinks briefly",
  medium: "Between speed and depth",
  high: "Thinks longer, for questions with several parts",
  xhigh: "Longer still, and slower",
  max: "As long as it can. The slowest, and costs the most",
};

export interface EffortProps {
  /** The model that answers. */
  model: string;
  /** Set when the chat has a choice of its own. */
  own: EffortChoice | null;
  /** The choice for all chats. */
  shared: EffortChoice;
  /** Null has the chat follow the choice for all chats again. */
  onChange: (choice: EffortChoice | null) => void;
  /** Makes this chat's choice the one for all chats. */
  onShare: () => void;
  /** The chat has questions, which the provider may still hold. */
  started: boolean;
}

/** How long the model of the chat in front thinks. Not there for models without levels. */
export function EffortSwitcher({ model, own, shared, onChange, onShare, started }: EffortProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const levels = levelsOf(model);
  const shown = open && levels.length > 0;
  useLayer(menu, { open: shown, onClose: () => setOpen(false), outside: ref });
  if (!levels.length) return null;

  const known = findModel(model);
  const name = labelFor(model);
  const usual = known?.usualEffort;
  const choice = own ?? shared;
  const effort = effortFor(model, choice);
  const text = effort ? EFFORT_NAMES[effort] : "Usual";
  const then = (work: () => void) => () => {
    work();
    setOpen(false);
  };
  const item = (id: EffortChoice, title: string, about: string) => {
    const on = id === (effort ?? "usual");
    return (
      <button key={id} type="button" className={`switcher-item ${on ? "sel" : ""}`} aria-current={on || undefined} data-autofocus={on || undefined} onClick={then(() => onChange(id === shared ? null : id))}>
        <span className="si-text">
          <span className="si-main">{title}</span>
          <span className="si-note">{about}</span>
        </span>
        {on && <Icon name="check" size={14} />}
      </button>
    );
  };

  return (
    <div className="effort" ref={ref}>
      <button
        type="button"
        className="switcher-trigger"
        onClick={() => setOpen((o) => !o)}
        title={`How long ${name} thinks before it answers${own ? ", chosen for this chat only" : ""}`}
        aria-expanded={shown}
        aria-haspopup="dialog"
      >
        <Icon name="gauge" size={15} />
        <span className="effort-text">
          {text}
          <span className="visually-hidden"> effort{own && ", this chat only"}</span>
        </span>
        {own && <span className="effort-own" aria-hidden />}
      </button>
      {shown && (
        <div className="popover effort-menu" ref={menu} role="dialog" aria-label="Thinking effort for this chat" tabIndex={-1}>
          <p className="effort-about">
            <strong>How long {name} thinks</strong>
            More helps with hard questions, but takes longer. {known?.free ? "" : "Thinking is paid like the answer."}
          </p>
          {item("usual", "Model decides", usual ? `Usually ${EFFORT_NAMES[usual]}` : "What it does by itself")}
          {levels.map((e) => item(e, EFFORT_NAMES[e], ABOUT[e]))}
          <div className="effort-foot">
            {own ? (
              <>
                <p>Only this chat uses this. For all chats it is “{EFFORT_NAMES[shared]}”.</p>
                <div className="switcher-chat-actions">
                  <button type="button" className="ghost-sm" onClick={then(() => onChange(null))}>
                    Use the one for all chats
                  </button>
                  <button type="button" className="ghost-sm" onClick={then(onShare)}>
                    Use this for all chats
                  </button>
                </div>
              </>
            ) : (
              <p>This is the choice for all chats, from Settings, Models. Another one here only changes this chat.</p>
            )}
            {started && !known?.free && <p>After a change, the next step can cost more once, because the provider has to read the chat again.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
