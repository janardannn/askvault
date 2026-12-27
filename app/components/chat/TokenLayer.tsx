"use client";

import { memo } from "react";

export interface Mark {
  start: number;
  end: number;
  blank?: boolean;
}

/**
 * The same text as in the message box, right behind it, with the links marked.
 * It has to wrap exactly as the box does, so marks may only change colours.
 */
export const TokenLayer = memo(function TokenLayer({ text, marks }: { text: string; marks: Mark[] }) {
  if (!marks.length) return null;
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const { start, end, blank } of [...marks].sort((a, b) => a.start - b.start)) {
    if (start < at) continue;
    out.push(text.slice(at, start), <mark key={start} className={blank ? "blank" : undefined}>{text.slice(start, end)}</mark>);
    at = end;
  }
  // the last character gives an empty last line its height
  return <div className="token-layer" aria-hidden>{out}{text.slice(at)}{"\u200b"}</div>;
});
