/** Puts the pieces of text on a PDF page back into lines and paragraphs. */

/** A run of text as pdf.js gives it. `transform` holds its size, angle and place. */
export interface TextRun {
  str: string;
  transform: number[];
  width: number;
  hasEOL: boolean;
}

interface Line {
  text: string;
  /** Distance down the page, along the direction the lines follow each other. */
  at: number;
  size: number;
}

/** A gap this many letters wide separates columns of a table, not words. */
const COLUMN = 2;

export function pageText(runs: TextRun[]): string {
  const lines = linesOf(runs);
  const steps = lines.slice(1).map((line, i) => line.at - lines[i].at).filter((step) => step > 0).sort((a, b) => a - b);
  const usual = steps[(steps.length - 1) >> 1] ?? 0;
  return lines
    .map((line, i) => {
      const step = i ? line.at - lines[i - 1].at : 0;
      return (step > usual * 1.35 && step > line.size * 1.2 ? "\n" : "") + line.text;
    })
    .join("\n")
    .replace(/(\p{Ll})[-\u2010\u00AD]\n(?=\p{Ll})/gu, "$1") // a word split at the end of a line
    .replace(/[\0-\x08\x0B-\x1F\u00AD]/g, "");
}

function linesOf(runs: TextRun[]): Line[] {
  const lines: Line[] = [];
  let text = "";
  let first: TextRun | null = null;
  const end = () => {
    if (first && text.trim()) lines.push({ text: text.trim(), at: distanceDown(first), size: sizeOf(first) });
    text = "";
    first = null;
  };
  for (const run of runs) {
    if (run.str.trim()) first ??= run;
    text += !run.str.trim() && first && run.width > COLUMN * sizeOf(first) ? "\t" : run.str;
    if (run.hasEOL) end();
  }
  end();
  return lines;
}

const sizeOf = ({ transform: [, , c, d] }: TextRun) => Math.hypot(c, d);

/** Works for pages that are turned sideways too. */
function distanceDown({ transform: [a, b, , , x, y] }: TextRun): number {
  const length = Math.hypot(a, b) || 1;
  return (x * b - y * a) / length;
}
