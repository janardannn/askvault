/** Reports as answers in a chat: what the model reads of them, and what they cost. */
import type { UIMessage } from "ai";
import { expect, test } from "vitest";
import { chatCost } from "@/app/lib/cost";
import { quotesNotFound } from "@/app/lib/quote-check";
import { finish, withoutCoverage } from "@/lib/analysis/compose";
import { limitsOf } from "@/lib/chats";
import { countTokens } from "@/lib/engine/parse";
import { checkChat } from "@/lib/storage/records";
import { chatFor, isWhole, keepReports, onlyIn, reportsIn, thoroughIn, thoroughTurn, withReports, withThorough } from "@/lib/thorough";
import { report } from "./storage-samples";

const here = { vaultId: "v", room: 10_000 };
const done = report({ id: "r1", markdown: "It went up.", cost: 0.2 });
const ask = (links?: Parameters<typeof thoroughTurn>[0]["links"]) => thoroughTurn({ text: "Pricing?", links }, { kind: "relevant" }, { folder: "Work" }, "v");
const answered = (id = "r1") => {
  const [q, a] = ask();
  return [q, withThorough(a, { ...thoroughIn(a)!, report: id })];
};
const find = (...all: ReturnType<typeof report>[]) => (id: string) => all.find((r) => r.id === id);
const said = (m: UIMessage) => m.parts.map((p) => (p.type === "text" ? p.text : `<${p.type}>`)).join();

test("a thorough question keeps its links and filters, and its answer knows the linked notes", () => {
  const links = [{ key: "k", link: { kind: "folder" as const, folder: "Work" } }];
  const [q, a] = thoroughTurn({ text: "Pricing?", links }, { kind: "notes", paths: ["a.md"] }, {}, "v");
  expect(q.metadata).toMatchObject({ thorough: true, links, filters: {} });
  expect(thoroughIn(a)).toEqual({ scope: { kind: "notes", paths: ["a.md"] }, linked: ["a.md"] });
  expect(a.metadata).toMatchObject({ vaultId: "v" });
  expect(thoroughIn(q)).toBeNull();
});

test("the model reads the report, and is told when there is none", () => {
  const [q, a] = answered();
  expect(withReports([q, a], find(done), here).map(said)).toEqual(["Pricing?", "It went up."]);
  expect(said(withReports(ask(), find(), here)[1])).toContain("There is no report yet");
  expect(said(withReports([q, a], find({ ...done, markdown: "", state: "running" }), here)[1])).toContain("There is no report yet");
  expect(said(withReports([q, a], find(), here)[1])).toContain("isn't in this browser");
});

test("the notes a report quotes go along, so it can be held back when one of them is left out", () => {
  const [q, a] = answered();
  const marks = (r: typeof done) => (withReports([q, a], find(r), here)[1].parts[0] as { providerMetadata?: { askvault: unknown } }).providerMetadata?.askvault;
  expect(marks(done)).toEqual({ paths: ["Work/pricing.md"], cites: true, firstAt: 0, writtenAt: done.updatedAt });
  expect(marks({ ...done, vaultId: "another" })).toEqual({ paths: ["Work/pricing.md"], cites: true, firstAt: 0, writtenAt: done.updatedAt, elsewhere: true });
});

test("two chats can show the same report, and only the last one takes it along", () => {
  const [one, two] = [chatFor(done, "c1"), chatFor(done, "c2")];
  expect(onlyIn("c1", ["r1", "r2"], [one, two])).toEqual(["r2"]);
  expect(onlyIn("c1", ["r1"], [one])).toEqual(["r1"]);
  expect(onlyIn("c1", ["r1"], null)).toEqual(["r1"]);
});

test("a report that is too long ends at a paragraph and says so, and the same one is the same message", () => {
  const long = { ...done, markdown: Array.from({ length: 200 }, (_, i) => `Paragraph ${i} about the price.`).join("\n\n") };
  const [q, a] = answered();
  const cut = withReports([q, a], find(long), { vaultId: "v", room: 200 })[1];
  expect(said(cut)).toMatch(/about the price\.\n\n\(The report goes on\./);
  expect(said(cut).length).toBeLessThan(1000);
  expect(withReports([q, a], find({ ...long }), { vaultId: "v", room: 200 })[1]).toBe(cut);
  expect(withReports([q, a], find({ ...long, updatedAt: 101 }), { vaultId: "v", room: 200 })[1]).not.toBe(cut);
});

test("a report from before Thorough was in the chat becomes a sound chat of its own", () => {
  const chat = chatFor(done, "c1");
  expect(checkChat(JSON.parse(JSON.stringify(chat)))).not.toBeNull();
  expect(reportsIn(chat.messages)).toEqual(["r1"]);
  expect(chat.messages[0].metadata).toMatchObject({ filters: { folder: "Work" }, thorough: true });
  expect(chat.id).toBe("c1"); // not the id of the report, which two devices would both use
});

test("a report counts with what it cost, and a plan costs nothing", () => {
  const usage = { role: "assistant", metadata: { usage: { input: 10, output: 5, cost: 0.1 } } };
  const total = chatCost([usage, ...answered()], find(done));
  expect(total).toMatchObject({ answers: 1, reports: 1, unknown: 0 });
  expect(total.cost).toBeCloseTo(0.3);
  expect(chatCost(ask(), find(done))).toMatchObject({ answers: 0, reports: 0, cost: 0 });
  expect(chatCost(answered(), find({ ...done, estimatedCost: null, cost: 0 }))).toMatchObject({ unknown: 1 });
});

test("a damaged report is noticed", () => {
  expect(isWhole(done)).toBe(true);
  for (const bad of [{ notes: null }, { notes: [null] }, { notes: [{ path: "a.md", findings: null }] }, { markdown: 5 }]) expect(isWhole({ ...done, ...bad } as never)).toBe(false);
});

test("in the chat, a report doesn't end with what already stands above it", () => {
  const notes = [{ path: "a.md", status: "read" as const, findings: [] }, { path: "b.md", status: "failed" as const, error: "Gone", findings: [] }];
  const r = report({ notes: notes as never, droppedQuotes: 2 });
  const whole = finish({ text: "It went up.\n\n---\n\nTwice.", remarks: ["Also relevant, but not mentioned above: [[a]]"] }, r, false);
  expect(whole).toContain("Read 1 of 2 notes.");
  expect(withoutCoverage({ ...r, markdown: whole })).toBe("It went up.\n\n---\n\nTwice.\n\n---\n\nAlso relevant, but not mentioned above: [[a]]");
  const plain = finish({ text: "It went up.", remarks: [] }, r, false);
  expect(withoutCoverage({ ...r, markdown: plain })).toBe("It went up.");
  // written before some notes were left out: those numbers aren't the ones above, so they stay
  expect(withoutCoverage({ ...r, notes: r.notes.slice(1), markdown: plain })).toContain("Read 1 of 2 notes.");
  expect(withoutCoverage({ ...r, markdown: "No line at all" })).toBe("No line at all");
});

test("a report in a script without spaces still fits its room", () => {
  const [q, a] = answered();
  const jp = { ...done, markdown: "価格は三月に十二ユーロへ上がりました。\n\n".repeat(400) };
  for (const room of [60, 1_912, 4_450]) expect(countTokens(said(withReports([q, a], find(jp), { vaultId: "v", room })[1]))).toBeLessThanOrEqual(room);
});

test("a damaged report is told about instead of stopping the chat", () => {
  const [q, a] = answered();
  const damaged = { ...done, notes: [{ path: "a.md", hash: "h", status: "read" }] } as unknown as typeof done;
  expect(said(withReports([q, a], find(damaged), here)[1])).toContain("can't be read any more");
  expect(withReports([q, a], find(done), here).map(said)).toEqual(["Pricing?", "It went up."]); // once it is whole again
});

// ---- quotes in what is said about a report ----------------------------------------

const QUOTE = "we raised it to twelve euros in the third week of March";
const long = { ...done, updatedAt: 1000, markdown: `${"It went up again, and nobody liked it.\n\n".repeat(400)}The note says "${QUOTE}" (Work/pricing.md:4).` };
/** Quotes that aren't found, for an answer that was written at this time. */
const missing = (at: number, all: Parameters<typeof find>) => {
  const later = { id: "a2", role: "assistant", metadata: { createdAt: new Date(at).toISOString() }, parts: [{ type: "text", text: `Your note says "${QUOTE}" (Work/pricing.md:4).` }] } as unknown as UIMessage;
  const question = { id: "q2", role: "user", parts: [{ type: "text", text: "When was that?" }] } as unknown as UIMessage;
  const messages = [...answered(), question, later];
  return quotesNotFound(withReports(messages, find(...all), { vaultId: "v", room: Infinity }), 3);
};

test("a quote from far down in a report is found, and one from nowhere isn't", () => {
  expect(missing(2000, [long])).toEqual([]);
  expect(missing(2000, [{ ...long, markdown: "It went up (Work/pricing.md:4)." }])).toHaveLength(1);
});

test("nothing is said about quotes when the report was written again since, or is gone", () => {
  expect(missing(2000, [{ ...long, updatedAt: 3000, markdown: "It went up (Work/pricing.md:4)." }])).toEqual([]);
  expect(missing(2000, [])).toEqual([]);
});

test("a made-up quote stays marked when the report only gets another name, or comes after it", () => {
  const other = { ...long, markdown: "It went up (Work/pricing.md:4)." };
  expect(missing(2000, [{ ...other, written: { first: 1000, last: 1000 }, updatedAt: 3000 }])).toHaveLength(1); // renamed since
  expect(missing(2000, [{ ...other, written: { first: 3000, last: 3000 }, updatedAt: 3000 }])).toHaveLength(1); // still being read then
  expect(missing(2000, [{ ...other, written: { first: 1000, last: 3000 }, updatedAt: 3000 }])).toEqual([]); // run again since
});

test("a quote that is in a report isn't called made up because the other device's clock is ahead", () => {
  expect(missing(2000, [{ ...long, written: { first: 3000, last: 3000 }, updatedAt: 3000 }])).toEqual([]);
});

test("a report keeps to its answer when another version of the chat doesn't know of it", () => {
  const [q, a] = answered();
  const [, plan] = ask();
  const behind = { ...plan, id: a.id };
  expect(keepReports([q, behind], [q, a])).toEqual([q, a]);
  const all = [q, a];
  expect(keepReports(all, [q, behind])).toBe(all);
  expect(keepReports(all, undefined)).toBe(all);
  const text = { ...a, parts: [{ type: "text", text: "Answered quickly." }] } as UIMessage;
  expect(keepReports([q, text], all)).toEqual([q, text]);
  // imports weren't always checked
  expect(keepReports([null, plan] as never, [null, a] as never)).toEqual([null, plan]);
  expect(keepReports([q, behind], null as never)).toEqual([q, behind]);
  expect(keepReports(null as never, all)).toBeNull();
});

test("the filter of a thorough question is the one on its card, also while linked notes are looked at", () => {
  const [q, a] = ask();
  expect(limitsOf(q, a)).toEqual({ folder: "Work" }); // as asked
  expect(limitsOf(q, withThorough(a, { scope: { kind: "relevant", filters: { folder: "Home" } } }))).toEqual({ folder: "Home" });
  expect(limitsOf(q, withThorough(a, { scope: { kind: "relevant", filters: {} } }))).toEqual({}); // taken away
  expect(limitsOf(q, withThorough(a, { scope: { kind: "notes", paths: [] }, limits: { folder: "Home" } }))).toEqual({ folder: "Home" });
  expect(limitsOf(q, undefined)).toEqual({ folder: "Work" });
});
