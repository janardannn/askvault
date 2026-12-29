"use client";

import { count } from "@/app/lib/format";
import { useGlide } from "@/lib/use-glide";

export interface Tab<T extends string> {
  id: T;
  label: string;
  count?: number | null;
}

/** Arrow keys move between tabs, as the tab pattern expects. */
export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  controls,
}: {
  label: string;
  tabs: Tab<T>[];
  value: T;
  onChange: (id: T) => void;
  controls: string;
}) {
  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const at = tabs.findIndex((t) => t.id === value);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const i = (next + tabs.length) % tabs.length;
    onChange(tabs[i].id);
    (e.currentTarget.children[i] as HTMLElement).focus();
  }
  const row = useGlide<HTMLDivElement>(value);
  return (
    <div ref={row} className="tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={t.id === value}
          aria-controls={controls}
          tabIndex={t.id === value ? 0 : -1}
          className={t.id === value ? "on" : ""}
          onClick={() => onChange(t.id)}
        >
          {t.label}{" "}
          {t.count != null && <span className="count">{count(t.count)}</span>}
        </button>
      ))}
    </div>
  );
}
