/** Reads the findings out of a model's answer, however it dressed them up. */

export interface RawFinding {
  claim: string;
  quote: string;
}

const MAX_CLAIM = 600;

/** Some models think out loud first, and one that is cut off may never get to the answer. */
export const withoutThinking = (text: string) => text.replace(/<think(?:ing)?>[\s\S]*?(?:<\/think(?:ing)?>|$)/gi, "").trim();

/**
 * Null when there is no usable answer. An empty list means nothing was relevant,
 * so it has to be the answer itself: a "[ ]" in a quote is only a checkbox.
 */
export function parseFindings(text: string): RawFinding[] | null {
  const said = withoutThinking(text);
  const answer = /^```\w*\s*([\s\S]*?)\s*```$/.exec(said)?.[1] ?? said;
  let nothing = false;
  let broken = false;
  for (let from = 0; ; from++) {
    const next = answer.slice(from).search(/[[{]/);
    if (next < 0) return nothing && !broken ? [] : null;
    from += next;
    const end = closingAt(answer, from);
    const value = end < 0 ? null : parseLoosely(answer.slice(from, end + 1));
    if (value === null) {
      // findings may be lost in there, so no empty list can speak for the answer any more
      broken ||= /^(?:\{\s*"|\[\s*[{"])/.test(answer.slice(from));
      continue;
    }
    const found = toFindings(value);
    if (!found) continue;
    if (found.length) return found;
    nothing ||= !Array.isArray(value) || end - from === answer.length - 1;
    from = end;
  }
}

function toFindings(value: unknown): RawFinding[] | null {
  const list = Array.isArray(value) ? value : (value as { findings?: unknown } | null)?.findings;
  if (!Array.isArray(list)) return null;
  const good = list.flatMap((item): RawFinding[] => {
    const { claim, quote } = (item ?? {}) as Partial<RawFinding>;
    if (typeof claim !== "string" || typeof quote !== "string") return [];
    if (!claim.trim() || !quote.trim()) return [];
    return [{ claim: claim.replace(/\s+/g, " ").trim().slice(0, MAX_CLAIM), quote }];
  });
  return list.length > 0 && good.length === 0 ? null : good;
}

function parseLoosely(json: string): unknown {
  for (const attempt of [json, json.replace(/,(\s*[\]}])/g, "$1")]) {
    try {
      return JSON.parse(attempt);
    } catch {
      /* try the next one */
    }
  }
  return null;
}

/** Where the bracket opened at `start` closes, ignoring brackets inside strings. */
function closingAt(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "[" || c === "{") depth++;
    else if ((c === "]" || c === "}") && --depth === 0) return i;
  }
  return -1;
}
