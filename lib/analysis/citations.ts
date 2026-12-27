/** Turns the numbers a model cites into the notes behind them. */

import type { Finding } from "./types";

const NUMBERS = String.raw`(?:\^|#|findings?\s*)?\d+(?:\s*(?:,|;|-|–|and|&)\s*#?\d+)*`;
// a link hung on a number would point wherever the model likes, so it goes too
export const CITATION = String.raw`(?:\[\s*${NUMBERS}\s*\]|【\s*${NUMBERS}[^】]*】)(?:\([^)\s]*\))?`;
const RUN = new RegExp(String.raw`([ \t]*)${CITATION}(?:[ \t]*${CITATION})*`, "gi");
const LONGEST_RANGE = 200;

function numbersIn(citation: string): number[] {
  const out: number[] = [];
  const inside = citation.replace(/\([^)\s]*\)/g, "").replace(/†[^】]*/g, "");
  for (const [, from, to] of inside.matchAll(/(\d+)(?:\s*[-–]\s*(\d+))?/g)) {
    const a = Number(from);
    const b = to ? Number(to) : a;
    if (b < a || b - a > LONGEST_RANGE) out.push(a, b);
    else for (let n = a; n <= b; n++) out.push(n);
  }
  return out;
}

/** Rewrites each run of citations. `write` gets the numbers that exist and may return "" to drop it. */
function replaceCitations(text: string, exists: (n: number) => boolean, write: (numbers: number[]) => string) {
  const cited = new Set<number>();
  const out = text.replace(RUN, (match, lead: string, at: number) => {
    const numbers = [...new Set(numbersIn(match))].filter(exists);
    if (numbers.length === 0) return "";
    numbers.forEach((n) => cited.add(n));
    const before = text[at - 1];
    const startsLine = before === undefined || before === "\n";
    return `${startsLine ? lead : lead || !/[\s(]/.test(before) ? " " : ""}${write(numbers)}`;
  });
  return { text: out, cited };
}

/** Keeps only numbers from `known`, for text that will be read by the model again. */
export function keepKnown(text: string, known: ReadonlySet<number>) {
  return replaceCitations(text, (n) => known.has(n), (numbers) => `[${numbers.join(", ")}]`);
}

/** "[2]" becomes "(Projects/plan.md:14)". Finding 1 is the first in the list. */
export function resolveCitations(text: string, findings: Finding[]) {
  return replaceCitations(
    text,
    (n) => n >= 1 && n <= findings.length,
    (numbers) => `(${[...new Set(numbers.map((n) => whereIs(findings[n - 1])))].join(", ")})`,
  );
}

export const whereIs = (f: Finding) => pathText(f.path, `:${f.line}`);

/** The exact path, shielded from Markdown when it has characters that mean something there. */
export function pathText(path: string, suffix = ""): string {
  const text = path + suffix;
  if (!/[*_`~<>[\]\\&#|$]/.test(path)) return text;
  const fence = path.includes("`") ? "``" : "`";
  return `${fence}${text}${fence}`;
}

/**
 * Reports are also saved as files for other apps to open, and some load images
 * and HTML on sight. A malicious note could use that to send text out.
 */
export function defang(markdown: string): string {
  return markdown.replace(/!(?=\[)/g, "! ").replace(/<(?!https?:\/\/|mailto:)(?=[a-z/!?])/gi, "&lt;");
}
