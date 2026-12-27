"use client";

import { fmtTokens, type CtxUsage } from "@/lib/usage";

const R = 9;
const AROUND = 2 * Math.PI * R;

export const fillTone = (pct: number) => (pct >= 88 ? "hot" : pct >= 65 ? "warm" : "cool");

/** How full the model's working space is for this chat. Opens the assistant settings. */
export function ContextRing({ usage, onClick }: { usage: CtxUsage; onClick: () => void }) {
  const { pct, used, budget } = usage;
  return (
    <button
      type="button"
      className={`ctx-ring ctx-${fillTone(pct)}`}
      onClick={onClick}
      title={`This chat fills ${pct}% of what the model can work with (about ${fmtTokens(used)} of ${fmtTokens(budget)} tokens)`}
      aria-label={`Chat space ${pct}% used. Open assistant settings`}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
        <circle className="ctx-track" cx="12" cy="12" r={R} />
        <circle
          className="ctx-fill"
          cx="12"
          cy="12"
          r={R}
          strokeDasharray={AROUND}
          strokeDashoffset={AROUND * (1 - Math.min(100, pct) / 100)}
          transform="rotate(-90 12 12)"
        />
      </svg>
      <span className="ctx-num">{pct}%</span>
    </button>
  );
}
