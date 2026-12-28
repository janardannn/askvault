/** Writes the report from checked findings, and states what was read. */

import type { AskReply, AskRequest } from "./ask";
import { defang, keepKnown, pathText, resolveCitations, whereIs } from "./citations";
import { condense, type Piece } from "./condense";
import { withoutThinking } from "./findings";
import { pieceOf, placeOf, roomForFindings, type Condensed } from "./plan";
import { COMBINE_SYSTEM, WRITE_AGAIN, WRITE_SYSTEM, writePrompt } from "./prompts";
import { checkQuotations, namesOf, type Sources } from "./quotations";
import { quoteChecker } from "./quotes";
import { inTurns } from "./turns";
import type { Finding, PlannedNote, Report } from "./types";

type Call = (request: Pick<AskRequest, "task" | "system" | "prompt">) => Promise<AskReply>;
type Notes = ReadonlyMap<string, PlannedNote>;

/** What the model made of the findings. It stays right for as long as they are the same. */
export interface Written {
  text: string;
  remarks: string[]; // about the text, for below the coverage
}

const UNCITED = "uncited"; // kept once the model has written a report without citations
const LONGEST_CLAIM = 200;
const LONGEST_QUOTE = 800; // the full quote stays with the report

/** The findings as the model gets to see them. */
export const piecesOf = (findings: Finding[], notes: Notes): Piece[] =>
  findings.map((f, i) => pieceOf([i + 1], describe(f, i + 1, notes.get(f.path)?.date)));

export async function writeText(o: {
  question: string;
  findings: Finding[];
  notes: Notes;
  model: string;
  condensed: Condensed;
  keep: (place: string, text: string) => Promise<void>;
  call: Call;
}): Promise<Written> {
  const { question, findings } = o;
  if (!findings.length) return { text: "Nothing in these notes answers your question.", remarks: [] };
  const sources = sourcesOf(o);
  const present = (raw: string, note = "") => {
    const checked = checkQuotations(raw, sources);
    const { text, cited } = resolveCitations(defang(checked.text), findings);
    return { cited, written: { text: text + note, remarks: remarksOn(uncited(findings, cited), checked.unmatched) } };
  };

  const rounds = condense(piecesOf(findings, o.notes), roomForFindings(o.model, question));
  let step = rounds.next();
  for (let round = 0; !step.done; round++) step = rounds.next(await combine(step.value, round, o));
  const material = joined(step.value.pieces);
  // a model that won't condense would keep this going for ever
  if (!step.value.fits) return present(material).written;

  const prompt = writePrompt(question, material);
  for (const again of o.condensed[UNCITED] === undefined ? ["", WRITE_AGAIN] : [WRITE_AGAIN]) {
    const reply = await o.call({ task: "write", system: WRITE_SYSTEM, prompt: prompt + again });
    const report = present(clean(reply.text), reply.truncated ? "\n\nThe model stopped before finishing this report." : "");
    if (report.cited.size) return report.written;
    if (!again) await o.keep(UNCITED, "");
  }
  const list = findings.map((f, i) => `- ${unnumbered(f.claim)} [${i + 1}]`).join("\n");
  return present(`The model wrote a report without saying which notes it came from, so here is what it found instead.\n\n${list}`).written;
}

/** Each condensed piece is kept as soon as it is in, so stopping halfway wastes nothing. */
async function combine(groups: Piece[][], round: number, o: Parameters<typeof writeText>[0]): Promise<Piece[]> {
  const pieces: Piece[] = [];
  await inTurns(groups, async (group, i) => {
    const numbers = group.flatMap((p) => p.numbers);
    let text = o.condensed[placeOf(round, i)];
    if (text === undefined) {
      const reply = await o.call({ task: "combine", system: COMBINE_SYSTEM, prompt: writePrompt(o.question, joined(group)) });
      const { text: shorter, cited } = keepKnown(clean(reply.text), new Set(numbers));
      // whatever the model left out goes back in, so no finding is lost on the way
      const missed = numbers
        .filter((n) => !cited.has(n))
        .map((n) => `- ${unnumbered(o.findings[n - 1].claim).slice(0, LONGEST_CLAIM)} [${n}]`);
      text = [shorter, ...missed].filter(Boolean).join("\n");
      await o.keep(placeOf(round, i), text);
    }
    pieces[i] = pieceOf(numbers, text);
  });
  return pieces;
}

/** The report as the user sees it, with its coverage. */
export function finish({ text, remarks }: Written, report: Report, byWords: boolean): string {
  return [text, "---", ...coverage(report, byWords), ...remarks].join("\n\n");
}

/** The report without the lines at its end that are shown above it in the chat anyway. */
export function withoutCoverage(report: Report): string {
  const at = report.markdown.lastIndexOf("\n\n---\n\n");
  if (at < 0) return report.markdown;
  const said = new Set(coverage(report, false));
  const rest = report.markdown.slice(at + 7).split("\n\n").filter((line) => !said.has(line));
  return [report.markdown.slice(0, at), ...(rest.length ? ["---", ...rest] : [])].join("\n\n");
}

function sourcesOf({ findings, notes, question }: { findings: Finding[]; notes: Notes; question: string }): Sources {
  // the mark between the quotes keeps two of them from being read as one
  const { find } = quoteChecker(findings.map((f) => unnumbered(f.quote)).join(" \u0001 "));
  return { find, names: [...notes.values()].flatMap((n) => namesOf(n.path, n.title)), question };
}

const joined = (pieces: Piece[]) => pieces.map((p) => p.text).join("\n\n");

/** A "[3]" inside a note must not be taken for finding 3. */
const unnumbered = (text: string) => text.replace(/[[【](\s*\^?\d[\d\s,;–-]*)[\]】]/g, "($1)");

const describe = (f: Finding, n: number, date?: string) =>
  `[${n}] ${JSON.stringify(f.path)}${date ? `, dated ${date}` : ""}\n${unnumbered(f.claim)}\nQuote: ${unnumbered(f.quote).slice(0, LONGEST_QUOTE)}`;

function clean(text: string): string {
  const answer = withoutThinking(text);
  return /^```(?:markdown|md)?\n([\s\S]*)\n```$/.exec(answer)?.[1].trim() ?? answer;
}

/** Notes with findings that the report never points to. */
function uncited(findings: Finding[], cited: ReadonlySet<number>): string[] {
  const used = new Set(findings.filter((_, i) => cited.has(i + 1)).map((f) => f.path));
  return [...new Set(findings.map((f) => f.path))].filter((p) => !used.has(p));
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function remarksOn(left: string[], unmatched: number): string[] {
  const remarks: string[] = [];
  if (left.length) remarks.push(`Also relevant, but not mentioned above: ${left.map((p) => pathText(p)).join(", ")}`);
  if (unmatched)
    remarks.push(
      `${count(unmatched, "quotation")} in this report didn't match any quote checked against your notes, so ${unmatched === 1 ? "it is" : "they are"} no longer shown as ${unmatched === 1 ? "one" : "quotations"}.`,
    );
  return remarks;
}

function coverage({ notes, leftOut = 0, unsure = [], unchecked, droppedQuotes }: Report, byWords: boolean): string[] {
  const failed = notes.filter((n) => n.status === "failed");
  const lines = [
    `Read ${notes.length - failed.length} of ${count(notes.length, "note")}.${failed.length ? ` ${failed.length} could not be read.` : ""}`,
  ];
  if (failed.length) lines.push(failed.map((n) => `- ${pathText(n.path)}: ${n.error}`).join("\n"));
  if (leftOut)
    lines.push(
      leftOut === 1
        ? "1 note is in a folder you left out since, so it was taken out."
        : `${leftOut} notes are in a folder you left out since, so they were taken out.`,
    );
  if (unchecked) lines.push(unchecked);
  if (unsure.length)
    lines.push(
      `${count(unsure.length, "note")} couldn't be opened, so it isn't known whether ${unsure.length === 1 ? "it belongs" : "they belong"} here: ${unsure.map((p) => pathText(p)).join(", ")}`,
    );
  if (byWords) lines.push("Notes added since the first run were looked for by their words only, not by meaning.");
  if (droppedQuotes)
    lines.push(
      droppedQuotes === 1
        ? "1 quote wasn't in the note it was said to come from, so it was left out."
        : `${droppedQuotes} quotes weren't in the notes they were said to come from, so they were left out.`,
    );
  return lines;
}
