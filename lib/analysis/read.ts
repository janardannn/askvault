/** Reads one note against the question and keeps only findings whose quotes check out. */

import type { Engine } from "../engine/protocol";
import type { AskReply, AskRequest } from "./ask";
import { parseFindings, type RawFinding } from "./findings";
import { partSize, tokensOf } from "./plan";
import { READ_AGAIN, READ_SYSTEM, readPrompt } from "./prompts";
import { quoteChecker } from "./quotes";
import type { Finding } from "./types";

type Call = (request: Pick<AskRequest, "task" | "system" | "prompt">) => Promise<AskReply>;

/** The live file, every page of it. */
export async function readWhole(engine: Engine, path: string): Promise<string> {
  let text = "";
  for (let page = 1; ; page++) {
    const got = await engine.readNote(path, { page });
    // the engine follows a note that moved, but a report has to name what it read
    if (got.path !== path) throw new Error("This note has been moved or deleted.");
    text += got.content;
    if (page >= got.pages) return text;
  }
}

export async function hashOf(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function findIn(o: {
  text: string;
  path: string;
  date: string;
  question: string;
  model: string;
  call: Call;
}): Promise<{ findings: Finding[]; dropped: number }> {
  const parts = splitText(o.text, partSize(o.model)).filter((p) => p.trim());
  const note = quoteChecker(o.text);
  const findings: Finding[] = [];
  let dropped = 0;
  for (const [i, text] of parts.entries()) {
    const prompt = readPrompt({ ...o, text, part: i + 1, parts: parts.length });
    for (const { claim, quote } of await answer(prompt, o.call)) {
      const found = note.verify(quote);
      if (found) {
        const known = findings.some((f) => f.quote === found.quote && f.claim === claim);
        if (!known) findings.push({ path: o.path, claim, ...found });
      } else if (!note.find(quote)) dropped++; // not there at all, rather than too short to count
    }
  }
  return { findings, dropped };
}

async function answer(prompt: string, call: Call): Promise<RawFinding[]> {
  let cutOff = false;
  for (const again of ["", READ_AGAIN]) {
    const reply = await call({ task: "read", system: READ_SYSTEM, prompt: prompt + again });
    const found = parseFindings(reply.text);
    if (found) return found;
    cutOff = reply.truncated;
  }
  throw new Error(cutOff ? "The model's answer was cut off." : "The model's answer couldn't be understood.");
}

/** Splits at line ends, and inside a line only when that line alone is too long. */
export function splitText(text: string, maxTokens: number): string[] {
  if (tokensOf(text) <= maxTokens) return [text];
  const parts: string[] = [];
  let lines: string[] = [];
  let size = 0;
  const flush = () => {
    if (lines.length) parts.push(lines.join("\n"));
    lines = [];
    size = 0;
  };
  for (const line of text.split("\n")) {
    const tokens = tokensOf(line) + 1;
    if (size + tokens > maxTokens) flush();
    if (tokens > maxTokens) {
      parts.push(...splitLine(line, maxTokens));
      continue;
    }
    lines.push(line);
    size += tokens;
  }
  flush();
  return parts;
}

function splitLine(line: string, maxTokens: number): string[] {
  const parts: string[] = [];
  let rest = line;
  while (tokensOf(rest) > maxTokens) {
    // no character takes less than a byte, so this many can't be too few to try
    let end = maxTokens * 4;
    while (tokensOf(rest.slice(0, end)) > maxTokens) end = Math.floor(end * 0.75);
    const space = rest.lastIndexOf(" ", end);
    if (space > end / 2) end = space + 1;
    else if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end--; // don't cut a character in half
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  if (rest) parts.push(rest);
  return parts;
}
