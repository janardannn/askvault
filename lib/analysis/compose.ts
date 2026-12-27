/** Writes the report from checked findings, and states what was read. */

import type { AskReply, AskRequest } from "./ask";
import { defang, keepKnown, pathText, resolveCitations, whereIs } from "./citations";
import { roomFor, tokensOf } from "./plan";
import { COMBINE_SYSTEM, WRITE_AGAIN, WRITE_SYSTEM, writePrompt } from "./prompts";
import type { Finding, NoteResult } from "./types";

type Call = (request: Pick<AskRequest, "task" | "system" | "prompt">) => Promise<AskReply>;

interface Piece {
  numbers: number[];
  text: string;
}

const NOTHING = "Nothing in these notes answers your question.";
const LONGEST_CLAIM = 200;
const LONGEST_QUOTE = 800; // the full quote stays with the report

export async function composeReport(o: {
  question: string;
  notes: NoteResult[];
  droppedQuotes: number;
  dates: ReadonlyMap<string, string>;
  model: string;
  call: Call;
}): Promise<string> {
  const findings = o.notes.flatMap((n) => n.findings);
  const { text, cited } = findings.length
    ? await write(o.question, findings, o)
    : { text: NOTHING, cited: new Set<number>() };
  return [text, "---", coverage(o.notes, o.droppedQuotes, uncited(findings, cited))].join("\n\n");
}

async function write(question: string, findings: Finding[], o: { dates: ReadonlyMap<string, string>; model: string; call: Call }) {
  const room = roomFor(o.model).text - tokensOf(question);
  let pieces = findings.map((f, i): Piece => ({ numbers: [i + 1], text: describe(f, i + 1, o.dates.get(f.path)) }));
  while (sizeOf(pieces) > room) {
    const before = sizeOf(pieces);
    pieces = await combine(question, pieces, findings, room, o.call);
    // a model that won't condense would keep this going for ever
    if (sizeOf(pieces) > before * 0.8) return resolveCitations(defang(joined(pieces)), findings);
  }

  const prompt = writePrompt(question, joined(pieces));
  for (const again of ["", WRITE_AGAIN]) {
    const reply = await o.call({ task: "write", system: WRITE_SYSTEM, prompt: prompt + again });
    const report = resolveCitations(defang(clean(reply.text)), findings);
    if (report.cited.size === 0) continue;
    if (reply.truncated) report.text += "\n\nThe model stopped before finishing this report.";
    return report;
  }
  const list = findings.map((f) => `- ${defang(f.claim)} (${whereIs(f)})`).join("\n");
  return {
    text: `The model wrote a report without saying which notes it came from, so here is what it found instead.\n\n${list}`,
    cited: new Set(findings.map((_, i) => i + 1)),
  };
}

async function combine(question: string, pieces: Piece[], findings: Finding[], room: number, call: Call): Promise<Piece[]> {
  const groups: Piece[][] = [];
  let size = Infinity;
  for (const piece of pieces) {
    const tokens = tokensOf(piece.text) + 1;
    if (size + tokens > room) {
      groups.push([]);
      size = 0;
    }
    groups.at(-1)!.push(piece);
    size += tokens;
  }
  const done = await Promise.allSettled(
    groups.map(async (group): Promise<Piece> => {
      const numbers = group.flatMap((p) => p.numbers);
      const reply = await call({ task: "combine", system: COMBINE_SYSTEM, prompt: writePrompt(question, joined(group)) });
      const { text, cited } = keepKnown(clean(reply.text), new Set(numbers));
      // whatever the model left out goes back in, so no finding is lost on the way
      const missed = numbers
        .filter((n) => !cited.has(n))
        .map((n) => `- ${unnumbered(findings[n - 1].claim).slice(0, LONGEST_CLAIM)} [${n}]`);
      return { numbers, text: [text, ...missed].filter(Boolean).join("\n") };
    }),
  );
  // every request is in by now, so what each one cost has been counted
  return done.map((d) => {
    if (d.status === "rejected") throw d.reason;
    return d.value;
  });
}

const joined = (pieces: Piece[]) => pieces.map((p) => p.text).join("\n\n");
const sizeOf = (pieces: Piece[]) => tokensOf(joined(pieces));

/** A "[3]" inside a note must not be taken for finding 3. */
const unnumbered = (text: string) => text.replace(/[[【](\s*\^?\d[\d\s,;–-]*)[\]】]/g, "($1)");

const describe = (f: Finding, n: number, date?: string) =>
  `[${n}] ${JSON.stringify(f.path)}${date ? `, dated ${date}` : ""}\n${unnumbered(f.claim)}\nQuote: ${unnumbered(f.quote).slice(0, LONGEST_QUOTE)}`;

function clean(text: string): string {
  const answer = text.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "").trim();
  return /^```(?:markdown|md)?\n([\s\S]*)\n```$/.exec(answer)?.[1].trim() ?? answer;
}

/** Notes with findings that the report never points to. */
function uncited(findings: Finding[], cited: ReadonlySet<number>): string[] {
  const used = new Set(findings.filter((_, i) => cited.has(i + 1)).map((f) => f.path));
  return [...new Set(findings.map((f) => f.path))].filter((p) => !used.has(p));
}

function coverage(notes: NoteResult[], droppedQuotes: number, left: string[]): string {
  const failed = notes.filter((n) => n.status === "failed");
  const read = notes.length - failed.length;
  const lines = [
    `Read ${read} of ${notes.length} ${notes.length === 1 ? "note" : "notes"}.${failed.length ? ` ${failed.length} could not be read.` : ""}`,
  ];
  if (failed.length) lines.push(failed.map((n) => `- ${pathText(n.path)}: ${n.error}`).join("\n"));
  if (left.length) lines.push(`Also relevant, but not mentioned above: ${left.map((p) => pathText(p)).join(", ")}`);
  if (droppedQuotes)
    lines.push(
      droppedQuotes === 1
        ? "1 quote wasn't in the note it was said to come from, so it was left out."
        : `${droppedQuotes} quotes weren't in the notes they were said to come from, so they were left out.`,
    );
  return lines.join("\n\n");
}
