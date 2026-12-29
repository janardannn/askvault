"use client";

import { useRef, useState } from "react";
import { ago, count } from "@/app/lib/format";
import { AUTO_FREE, labelFor, resolveModel, type CatalogModel } from "@/lib/catalog";
import { fmtCost, type Tier } from "@/lib/models";
import { usePrices } from "@/lib/settings";
import { fmtTokens } from "@/lib/usage";
import { useCatalog } from "@/lib/use-catalog";
import { useLayer } from "@/lib/use-layer";
import { Icon } from "./ui/Icon";

const TOP = 10;
/** What the menu needs to know when it changes one chat instead of all of them. */
export interface ChatChoice {
  /** The chat has a model of its own. */
  own: boolean;
  /** The model for all chats. */
  shared: string;
  /** Has the chat follow the model for all chats again. */
  onFollow: () => void;
  /** Makes this chat's model the one for all chats. */
  onShare: () => void;
}

/** One more choice, above the models: to leave it to askvault. */
export interface AutoChoice {
  id: string;
  label: string;
  note: string;
}

const nameOf = (value: string) => (value === AUTO_FREE ? "the best free model" : labelFor(value));

const TIERS: { tier: Tier; title: string; rule: string }[] = [
  { tier: "free", title: "Free", rule: "" },
  { tier: "affordable", title: "Low cost", rule: "up to $3 in, $5 out" },
  { tier: "premium", title: "Premium", rule: "costs more" },
];

export function ModelSwitcher({
  value,
  onChange,
  chat,
  auto: leave,
  label = chat ? "Choose a model for this chat" : "Choose a model",
  block = false,
}: {
  value: string;
  onChange: (model: string) => void;
  chat?: ChatChoice;
  auto?: AutoChoice;
  /** What the menu is for. */
  label?: string;
  block?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const { models, fetchedAt, failed, best } = useCatalog();
  const prices = usePrices() || !chat; // the one for all chats is chosen in Settings, where they always show

  const menu = useRef<HTMLDivElement>(null);
  useLayer(menu, { open, onClose: () => setOpen(false), outside: ref });

  function choose(id: string) {
    onChange(id);
    setOpen(false);
    setQuery("");
  }

  const q = query.trim().toLowerCase();
  const found = q
    ? models.filter((m) => `${m.label} ${m.id} ${m.provider}`.toLowerCase().includes(q)).slice(0, 40)
    : [];
  const left = value === leave?.id;
  const actual = left ? leave!.label : resolveModel(value);
  const auto = value === AUTO_FREE;

  const item = (m: CatalogModel) => (
    <button
      type="button"
      key={m.id}
      title={m.id}
      aria-current={m.id === value || undefined}
      className={`switcher-item ${m.id === value ? "sel" : ""}`}
      onClick={() => choose(m.id)}
    >
      <span className="si-text">
        <span className="si-main">{m.label}</span>
        <span className="si-note">
          by {m.provider}, {fmtTokens(m.context)} context
        </span>
      </span>
      {(prices || m.free) && <span className={`si-cost ${m.free ? "free" : ""}`}>{fmtCost(m.inCost, m.outCost)}</span>}
    </button>
  );

  return (
    <div className={`switcher ${block ? "switcher-block" : ""}`} ref={ref}>
      <button
        type="button"
        className="switcher-trigger"
        onClick={() => setOpen((o) => !o)}
        title={`Model: ${actual}${chat?.own ? ", only in this chat" : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <span className="switcher-label">
          {left ? leave!.label : auto && best.current ? `Best free · ${labelFor(best.current)}` : labelFor(value)}
        </span>
        {chat?.own && <span className="switcher-own">this chat</span>}
        <Icon name="down" size={13} />
      </button>

      {open && (
        <div className="switcher-menu" ref={menu} role="dialog" aria-label={label} tabIndex={-1}>
          {chat && <ThisChat {...chat} value={value} onDone={() => setOpen(false)} />}
          {leave && (
            <button type="button" className={`switcher-item ${left ? "sel" : ""}`} aria-current={left || undefined} onClick={() => choose(leave.id)}>
              <span className="si-text">
                <span className="si-main">{leave.label}</span>
                <span className="si-note">{leave.note}</span>
              </span>
            </button>
          )}
          <button
            type="button"
            className={`switcher-item switcher-auto ${auto ? "sel" : ""}`}
            onClick={() => choose(AUTO_FREE)}
          >
            <span className="si-text">
              <span className="si-main">Best free</span>
              <span className="si-note">
                {best.current
                  ? `Now ${labelFor(best.current)}. Follows the most used free model that works, and tells you when it changes.`
                  : "Follows the most used free model that works, and tells you when it changes."}
              </span>
            </span>
            <span className="si-cost free">free</span>
          </button>

          {/* not a <form>, so it can sit inside the onboarding form */}
          <div className="switcher-custom">
            <input
              type="search"
              className="field"
              data-autofocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                if (found[0]) choose(found[0].id);
              }}
              placeholder={models.length ? `Search ${count(models.length)} models` : "Search models"}
              aria-label="Search models"
              spellCheck={false}
            />
          </div>

          {q ? (
            <div className="sm-results">
              {found.map(item)}
              {found.length === 0 && (
                <div className="sm-empty">
                  No model matches “{query.trim()}”. Only models that can search your notes are listed.
                </div>
              )}
            </div>
          ) : (
            <div className="sm-cols">
              {TIERS.map(({ tier, title, rule }) => (
                <div className="sm-col" key={tier}>
                  <div className="switcher-head">
                    {title} {prices && rule && <span className="sm-head-rule">{rule}</span>}
                  </div>
                  {models.filter((m) => m.tier === tier).slice(0, TOP).map(item)}
                </div>
              ))}
            </div>
          )}

          <div className="sm-updated">
            {fetchedAt
              ? `Most used on OpenRouter this week. ${prices ? "Prices are per million tokens. " : ""}${failed ? "Couldn't refresh, list from" : "Updated"} ${ago(fetchedAt)}.`
              : failed
                ? "Couldn't load the model list. Check your connection."
                : "Loading models"}{" "}
            The name after “by” is who made a model. OpenRouter picks the company that runs it.
          </div>
        </div>
      )}
    </div>
  );
}

function ThisChat({ own, shared, value, onFollow, onShare, onDone }: ChatChoice & { value: string; onDone: () => void }) {
  if (!own)
    return (
      <p className="switcher-chat">
        This chat uses the model for all chats. Choose another one here to change only this chat. The model for all chats is under Settings, Models.
      </p>
    );
  const then = (work: () => void) => () => {
    work();
    onDone();
  };
  return (
    <div className="switcher-chat">
      <p>
        Only this chat uses {nameOf(value)}. Other chats use {nameOf(shared)}, unless they have their own.
      </p>
      <div className="switcher-chat-actions">
        <button type="button" className="ghost-sm" onClick={then(onFollow)}>
          Use the model for all chats
        </button>
        <button type="button" className="ghost-sm" onClick={then(onShare)}>
          Use this one for all chats
        </button>
      </div>
    </div>
  );
}
