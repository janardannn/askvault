"use client";

import { useRef, useState } from "react";
import { ago, count } from "@/app/lib/format";
import { AUTO_FREE, labelFor, resolveModel, type CatalogModel } from "@/lib/catalog";
import { fmtCost, type Tier } from "@/lib/models";
import { fmtTokens } from "@/lib/usage";
import { useCatalog } from "@/lib/use-catalog";
import { useLayer } from "@/lib/use-layer";
import { Icon } from "./ui/Icon";

const TOP = 10;
const TIERS: { tier: Tier; title: string; rule: string }[] = [
  { tier: "free", title: "Free", rule: "" },
  { tier: "affordable", title: "Low cost", rule: "up to $3 in, $5 out" },
  { tier: "premium", title: "Premium", rule: "costs more" },
];

export function ModelSwitcher({
  value,
  onChange,
  block = false,
}: {
  value: string;
  onChange: (model: string) => void;
  block?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const { models, fetchedAt, failed, best } = useCatalog();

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
  const actual = resolveModel(value);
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
      <span className={`si-cost ${m.free ? "free" : ""}`}>{fmtCost(m.inCost, m.outCost)}</span>
    </button>
  );

  return (
    <div className={`switcher ${block ? "switcher-block" : ""}`} ref={ref}>
      <button
        type="button"
        className="switcher-trigger"
        onClick={() => setOpen((o) => !o)}
        title={`Model: ${actual}`}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <span className="switcher-label">
          {auto && best.current ? `Best free · ${labelFor(best.current)}` : labelFor(value)}
        </span>
        <Icon name="down" size={13} />
      </button>

      {open && (
        <div className="switcher-menu" ref={menu} role="dialog" aria-label="Choose a model" tabIndex={-1}>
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
                    {title} {rule && <span className="sm-head-rule">{rule}</span>}
                  </div>
                  {models.filter((m) => m.tier === tier).slice(0, TOP).map(item)}
                </div>
              ))}
            </div>
          )}

          <div className="sm-updated">
            {fetchedAt
              ? `Most used on OpenRouter this week. Prices are per million tokens. ${failed ? "Couldn't refresh, list from" : "Updated"} ${ago(fetchedAt)}.`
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
