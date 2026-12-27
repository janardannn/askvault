"use client";

import { useEffect, useRef, useState } from "react";
import { AUTO_FREE, labelFor, resolveModel, type CatalogModel } from "@/lib/catalog";
import { fmtCost, type Tier } from "@/lib/models";
import { useCatalog } from "@/lib/use-catalog";

const TOP = 10;
const TIERS: { tier: Tier; title: string; rule: string }[] = [
  { tier: "free", title: "Free", rule: "$0" },
  { tier: "affordable", title: "Affordable", rule: "≤$3 in · ≤$5 out" },
  { tier: "premium", title: "Premium", rule: "pricier" },
];

function ago(ts: number): string {
  const m = Math.floor((Date.now() - ts) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} days ago`;
}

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

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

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
      className={`switcher-item ${m.id === value ? "sel" : ""}`}
      onClick={() => choose(m.id)}
    >
      <span className="si-text">
        <span className="si-main">{m.label}</span>
        <span className="si-note">{m.provider}</span>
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
        title={actual}
        aria-expanded={open}
      >
        <span className="dot" />
        <span className="switcher-label">
          {auto && best.current ? `Best free · ${labelFor(best.current)}` : labelFor(value)}
        </span>
        <svg width="11" height="11" viewBox="0 0 24 24" className="chev" aria-hidden>
          <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.5" />
        </svg>
      </button>

      {open && (
        <div className="switcher-menu">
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
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                if (found[0]) choose(found[0].id);
              }}
              placeholder={models.length ? `Search ${models.length} models…` : "Search models…"}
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
                    {title} <span className="sm-head-rule">{rule}</span>
                  </div>
                  {models.filter((m) => m.tier === tier).slice(0, TOP).map(item)}
                </div>
              ))}
            </div>
          )}

          <div className="sm-updated">
            {fetchedAt
              ? `Most used on OpenRouter this week · ${failed ? "couldn't refresh, list from" : "updated"} ${ago(fetchedAt)}`
              : failed
                ? "Couldn't load the model list. Check your connection."
                : "Loading models…"}
          </div>
        </div>
      )}
    </div>
  );
}
