import type { UIMessage } from "ai";
import { expect, test } from "vitest";
import { quotesNotFound } from "@/app/lib/quote-check";

/* eslint-disable @typescript-eslint/no-explicit-any */

const HARBOUR = "Projects/Harbour app/Harbour app.md";
const note = [
  "---", "tags: [harbour, sqlite]", "---", "# Harbour app", "",
  "A small app for booking *boat berths*. Two of us, evenings only.", "",
  "## Decisions", "",
  "**2026-10-02** We picked SQLite on the device and sync later. A server first would have cost us the whole autumn.", "",
  "- [ ] Who answers the phone when a booking fails?",
  "- [x] Do we need push messages? No, text messages are enough.", "",
  "1. Ask [the harbour office](https://example.com/office?a=1) about cash.",
  "2. See [[Harbour interviews|the interviews]] and [[Offline sync]].", "",
  "| When | What |", "|---|---|", "| October | Dropped the live map, it drained the battery |", "",
  "She said “don’t ship on Fridays” – and we agreed. It costs $10.50 a month, or 1,200 a year.",
  "Le café du coin est fermé. Ich habe gestern lange mit dem Hafenmeister gesprochen.",
  "昨日は港でSQLiteについて長く話しました。とても楽しかったです。",
  "Run `npm run build` before every release, and never on a ferry.",
].join("\n");

const done = (tool: string, output: unknown, input: unknown = {}) => ({ type: `tool-${tool}`, toolCallId: "t", state: "output-available", input, output });
const read = (content = note, over: object = {}, input: object = {}) => done("read_note", { path: HARBOUR, content, page: 1, pages: 1, modifiedAt: "2026-12-01", ...over }, { path: HARBOUR, ...input });
const section = (text: string, over: object = {}) => ({ path: HARBOUR, heading: "Harbour app > Decisions", startLine: 8, endLine: 10, text, score: 1, via: ["keyword"], ...over });
const says = (text: string) => ({ type: "text", text });
let ids = 0;
const message = (role: string, ...parts: any[]) => ({ id: `m${++ids}`, role, parts: parts.map((p) => (typeof p === "string" ? says(p) : p)) }) as unknown as UIMessage;
const asked = (text = "What did I decide about the harbour app?") => message("user", text);
const answered = (...parts: any[]) => message("assistant", ...parts);

/** What is reported under the last message. */
const check = (...messages: UIMessage[]) => quotesNotFound(messages, messages.length - 1);
/** The same for one answer that read the whole note. */
const after = (text: string, question?: string) => check(asked(question), answered(read(), text));

test.each([
  // word for word, however it is marked and however the note is written
  `You wrote: "We picked SQLite on the device and sync later." (${HARBOUR}:10)`,
  `“we picked SQLite on the device and sync later” — ${HARBOUR}`,
  "Your note says: 'A small app for booking boat berths. Two of us, evenings only.'",
  `> We picked SQLite on the device and sync later. A server first would have cost us the whole autumn.\n> — ${HARBOUR}, 2 October 2026`,
  `> **2026-10-02** We picked SQLite on the device and sync later. (${HARBOUR}:10)`,
  `> "We picked SQLite on the device and sync later." — Harbour app, October`,
  "You wrote: *A server first would have cost us the whole autumn.*",
  `In [Harbour app](Projects/Harbour%20app/Harbour%20app.md) you ask: "Who answers the phone when a booking fails?"`,
  `You noted "Do we need push messages? No, text messages are enough." (${HARBOUR}:13)`,
  `You wrote "Ask the harbour office about cash" and "See the interviews and Offline sync" (${HARBOUR}).`,
  `| Note | Quote |\n|---|---|\n| ${HARBOUR} | "Dropped the live map, it drained the battery" |`,
  `You wrote: "She said 'don't ship on Fridays' - and we agreed."`,
  `It "costs $10.50 a month, or 1200 a year" (${HARBOUR}:21).`,
  `You wrote "Run npm run build before every release" (${HARBOUR}).`,
  `&ldquo;We picked SQLite on the device and sync later&rdquo; (${HARBOUR})`,
  // other languages, with their own marks
  `Du schreibst: „Ich habe gestern lange mit dem Hafenmeister gesprochen“ (${HARBOUR}).`,
  `Vous avez écrit « Le café du coin est fermé » (${HARBOUR}).`,
  `あなたは「昨日は港で SQLite について長く話しました」と書いています (${HARBOUR})。`,
  // shortened or put together
  `You wrote "We picked SQLite … A server first would have cost us the whole autumn" (${HARBOUR}).`,
  `You wrote "We picked SQLite on the device [...] would have cost us the whole autumn." (${HARBOUR})`,
  `You wrote "[They] picked SQLite on the device and sync later" (${HARBOUR}).`,
  `> We picked SQLite on the device and sync later.\n> …\n> She said “don’t ship on Fridays”`,
  `> **Decision:** We picked SQLite on the device and sync later.\n>\n> **Dropped:** Dropped the live map, it drained the battery`,
  `> 2 October 2026: We picked SQLite on the device and sync later.`,
  `> We picked SQLite on the device and sync later.\n>\n> *${HARBOUR}, lines 10 to 10*`,
  `You wrote “We picked SQLite on the device and sync later”, then “Dropped the live map” (${HARBOUR}).`,
  `- **Database** – "We picked SQLite on the device" (${HARBOUR})\n- **Map** – "Dropped the live map" (${HARBOUR})`,
  `Your rule was ‘never on a ferry’. That's from ‘${HARBOUR}’, and it's the crew's own.`,
])("a quote that is in the note is never reported: %s", (text) => {
  expect(after(text)).toEqual([]);
});

test.each([
  // titles, headings, paths, tags
  `The note "Harbour app" has a section called "Decisions", and "${HARBOUR}" is its path.`,
  `See "Harbour app/Harbour app.md", under "Harbour app > Decisions".`,
  'You were reading "The Left Hand of Darkness" and "How to Do Nothing in a Very Busy World".',
  // what was looked for
  `I searched for "sqlite autumn decision", "Harbour office payment by cash" and "berth prices per night in summer", but only ${HARBOUR} came up.`,
  `I looked for "Moving the whole company to Lisbon next year" and found nothing in ${HARBOUR}.`,
  `There is no mention of "moving the whole company to Lisbon next year" in ${HARBOUR}.`,
  `None of your notes says "We will move the whole company to Lisbon next year".`,
  `You never wrote "I will move the whole company to Lisbon", as far as I can see.`,
  // figures of speech and words held at a distance
  `Your "deep work" block and the so-called "quick win" were dropped (${HARBOUR}).`,
  `This is a "move fast and break things" kind of plan (${HARBOUR}).`,
  `It is the old "if it ain't broke then don't ever fix it" attitude.`,
  `You said "no" to the live map, and "yes" to text messages (${HARBOUR}).`,
  "It isn't the users' fault, it's the teams' and the '90s rock 'n' roll crowd's.",
  'A 27" screen, a 5\' 10" desk and a "$5" cable.',
  `In short, you want what people call "a calm little company with no meetings at all".`,
  `It stands for "write ahead logging in one single file".`,
  `By "sync later" you mean "The phone keeps its own copy until there is a signal".`,
  `The well-known "What you see is all there is" idea isn't in your note.`,
  `I found no note called "The long road to Lisbon and back again".`,
  // things to do next
  'You could ask: "How has my thinking about the harbour app changed since spring?"',
  `You could ask:\n\n- "How has my thinking about the harbour app changed since spring?"\n- "What did the harbour office say about paying in cash?"\n- "List every decision I made this autumn, with its reason."`,
  `Try searching for "Everything the harbour office has ever told us".`,
  `Would you like me to go on? For example "Compare this with the interviews from last spring".`,
  `You might add a line such as "We decided to keep payments out until spring" to ${HARBOUR}.`,
  `I would rename the section to "Decisions we made in the autumn of 2026" in ${HARBOUR}.`,
  // the assistant's own writing
  "Here is a draft:\n\n> Hi Dana,\n>\n> We picked a database for the app last week, and I would like your view.\n\n> Thanks, and see you on the ferry next Monday.",
  "## Suggested wording\n\n> The app will keep everything on the phone, so it works at sea.",
  "> **Note:** I only saw the best matches, so this list may be incomplete.",
  "> [!warning] Not everything was read\n> There may be more in the notes that were left out.",
  "**In short**\n\n> You chose to keep data on the phone, and to leave payments for spring.",
  `A good way to put it: "Data stays on the phone until there is a signal."`,
  `Summary of ${HARBOUR}:\n\n> The app is small on purpose, and data stays on the phone.`,
  `Here's an email:\n\n> Hi Dana,\n>\n> I agree, let's open in March and do it properly.\n>\n> See you soon`,
  `It costs $10.50 a month (${HARBOUR}).\n\n> The note doesn't give a price for the other seasons.`,
  `> **Key takeaway:** the hard part is the phone, not the database.`,
  `### Main risk\n\n> One electrician decides the opening date.\n\nThat is a condition in ${HARBOUR}.`,
  `She'd probably say: "Just open the door and take it one berth at a time."`,
  // a translation says so
  `You wrote "The café on the corner is closed today" (translated from French, ${HARBOUR}).`,
  // code
  `Run \`git commit -m "We will move the whole company to Lisbon"\` first.\n\n\`\`\`sh\necho "We will move the whole company to Lisbon"\n> not a quote either, but output\n\`\`\``,
  // cut off in the middle
  `You wrote "We picked SQLite on the device and sync la`,
])("what isn't a quote from a note is left alone: %s", (text) => {
  expect(after(text)).toEqual([]);
});

const LISBON = "We will move the whole company to Lisbon next year";
test.each([
  `You wrote: "${LISBON}." (${HARBOUR}:12)`,
  `Your note says “${LISBON}”.`,
  `"${LISBON}," you wrote in October.`,
  `- **${HARBOUR}**: "${LISBON}"`,
  `| ${HARBOUR} | "${LISBON}" |`,
  `The clearest line is "${LISBON}".`,
  `The plan is that "${LISBON}" (${HARBOUR}).`,
  `In \`${HARBOUR}\`, the plan is described as "${LISBON.toLowerCase()}".`,
  `From ${HARBOUR}:\n\n> ${LISBON}`,
  `> ${LISBON}\n> — ${HARBOUR}`,
  `> We picked SQLite on the device and sync later.\n> ${LISBON}`,
  `You wrote: "We picked SQLite on the device and sync later — ${LISBON}" (${HARBOUR}).`,
  `You wrote: "We picked SQLite on the device and sync later (${LISBON})" (${HARBOUR}).`,
  `You wrote in October:\n\n- "${LISBON}"`,
  `You wrote: *${LISBON}* (${HARBOUR}).`,
  `Du schreibst: „${LISBON}“ (${HARBOUR}).`,
  `You wrote "We picked SQLite … ${LISBON.slice(3)}" (${HARBOUR}).`,
  `I couldn't find a date, but you wrote "${LISBON}".`,
  `| Date | What you wrote |\n| --- | --- |\n| 2 Oct | "${LISBON}." |`,
  `You wrote “We picked SQLite on the device and sync later”, then “${LISBON}” (${HARBOUR}).`,
  `## What you decided\n\n"${LISBON}." — [Harbour app](Projects/Harbour%20app/Harbour%20app.md#L10)`,
  `あなたは「We picked SQLite on the device」と「${LISBON}」と書いています (${HARBOUR})。`,
])("a quote that isn't there is reported: %s", (text) => {
  const quotes = after(text);
  expect(quotes).toHaveLength(1);
  expect(quotes[0].toLowerCase()).toContain("move the whole company to lisbon next year");
  expect(quotes[0]).not.toMatch(/\[\d+\]|["“”*>]/);
});

test("small changes to the words are noticed, and each quote is reported once", () => {
  const text = [
    `You wrote "We picked Postgres on the device and sync later" (${HARBOUR}).`,
    `And again: you wrote "We picked Postgres on the device and sync later".`,
    `You also wrote "It costs $10 a month" and "We picked SQLite on the device".`,
  ].join("\n\n");
  expect(after(text)).toEqual(["We picked Postgres on the device and sync later", "It costs $10 a month"]);
});

test("every kind of tool result counts, in today's shapes and the older ones", () => {
  const search = done("search_notes", [section("## Decisions\nWe picked SQLite on the device")], { query: "how the harbour office wants its money" });
  const exact = done("find_exact", { matches: 1, notes: 1, hits: [{ path: "Journal/2026-05-03.md", line: 4, text: "The ferry was late again and nobody minded" }] });
  const list = done("list_notes", { total: 1, notes: [{ path: "Ideas/x.md", title: "What I would do with a very long winter" }] });
  const related = done("related_notes", [{ path: "Work/How we plan a quarter without any meetings.md", title: "t", why: "links to" }]);
  const old = [
    done("search_vault", [{ path: "a.md", matches: [{ line: 3, text: "The kettle is behind the blue door now" }] }, { path: "All the kettles I have ever owned.md", matches: [] }]),
    done("list_notes", ["Notes on boats and other slow things.md", { path: "Letters I never sent to the harbour office.md" }]),
    done("read_note", { path: "b.md", content: "Nobody had opened that window since the war", truncated: false }),
  ];
  const text = [
    "We picked SQLite on the device", "how the harbour office wants its money", "The ferry was late again and nobody minded", "What I would do with a very long winter",
    "How we plan a quarter without any meetings", "The kettle is behind the blue door now", "All the kettles I have ever owned", "Notes on boats and other slow things",
    "Letters I never sent to the harbour office", "Nobody had opened that window since the war",
  ].map((q) => `You wrote "${q}".`);
  expect(check(asked(), answered(search, exact, list, related, ...old, ...text))).toEqual([]);
  expect(check(asked(), answered(...text))).toHaveLength(10);
});

test("earlier answers' notes and the person's own words count too, later ones don't", () => {
  const first = [asked(), answered(read(), "Here.")];
  const quote = answered('You wrote "We picked SQLite on the device and sync later", and "I am thinking of selling the boat this spring".');
  expect(check(...first, asked("I am thinking of selling the boat this spring"), quote)).toEqual([]);
  expect(check(asked("I am thinking of selling the boat this spring"), ...first, answered(...quote.parts))).toEqual([]);
  const messages = [asked(), answered(done("search_notes", [section("Nothing much")]), ...quote.parts), asked("And?"), answered(read(), "I am thinking of selling the boat this spring")];
  expect(quotesNotFound(messages, 1)).toHaveLength(2);
});

test("a quote that runs over two pages is found once both were read, also in different answers", () => {
  const cut = note.indexOf("server first");
  const page = (n: number) => read(n === 1 ? note.slice(0, cut) : note.slice(cut), { page: n, pages: 2 }, { page: n });
  const text = `You wrote: "We picked SQLite on the device and sync later. A server first would have cost us the whole autumn." (${HARBOUR})`;
  expect(check(asked(), answered(page(1), page(2), text))).toEqual([]);
  expect(check(asked(), answered(page(2), page(1), text))).toEqual([]);
  expect(check(asked(), answered(page(1), "First half."), asked("go on"), answered(page(2), text))).toEqual([]);
  // the same for sections that follow each other
  const sections = [section(note.slice(cut), { startLine: 11, endLine: 40 }), section(note.slice(0, cut), { startLine: 1, endLine: 10 })];
  expect(check(asked(), answered(done("search_notes", sections), text))).toEqual([]);
});

const doubtful: [string, any[]][] = [
  ["a page of a longer note", [read(note, { pages: 3 })]],
  ["an older note that was cut", [done("read_note", { path: HARBOUR, content: note, truncated: true })]],
  ["an older search with a line that was cut", [done("search_vault", [{ path: "a.md", matches: [{ line: 1, text: "word ".repeat(80) }] }])]],
  ["an exact match in a very long line", [done("find_exact", { matches: 1, notes: 1, hits: [{ path: "a.md", line: 4, text: "…of the boats that came in" }] })]],
  ["more exact matches than are listed", [done("find_exact", { matches: 90, notes: 9, hits: Array.from({ length: 40 }, (_, i) => ({ path: "a.md", line: i, text: "boat" })) })]],
  ["a result that is missing", [{ type: "tool-read_note", toolCallId: "t", state: "output-available", input: { path: "a.md" } }]],
  ["a step without its result", [{ type: "tool-read_note", toolCallId: "t", state: "input-available", input: { path: "a.md" } }]],
  ["a result that was cleared", [done("search_notes", "[Result removed to save space. Call the tool again if you need it.]")]],
  ["a note whose text was cleared", [read("[Result removed to save space. Call the tool again if you need it.]")]],
  ["a tool nobody knows", [done("weather", "sunny")]],
  ["no notes at all", []],
];
test.each(doubtful)("after %s, only long quotes that are said to be from the notes or the person count", (_, parts) => {
  const last = (text: string) => check(asked(), answered(...parts, text));
  expect(last(`The clearest line is "${LISBON}".`)).toEqual([]);
  expect(last(`> ${LISBON}`)).toEqual([]);
  expect(last('You wrote "We move to Lisbon".')).toEqual([]);
  expect(last(`You wrote "${LISBON}".`)).toEqual([LISBON]);
  expect(last(`It is planned: "${LISBON}" (${HARBOUR}).`)).toEqual([LISBON]);
  expect(last(`From ${HARBOUR}:\n\n> ${LISBON}`)).toEqual([LISBON]);
});

test("a gap in an earlier result makes a later answer doubtful as well", () => {
  const rest = () => [asked("And now?"), answered(read(), `The clearest line is "${LISBON}".`)];
  expect(check(asked(), answered(read(), "Here."), ...rest())).toHaveLength(1);
  expect(check(asked(), answered(read(note, { path: "b.md", pages: 2 }), "Here."), ...rest())).toEqual([]);
});

test("a failed step gave the answer nothing but its message", () => {
  const failed = { type: "tool-read_note", toolCallId: "t", state: "output-error", input: { path: HARBOUR, heading: "Plans" }, errorText: `"${HARBOUR}" has no heading "Plans". Its headings are: Everything we decided in the long autumn` };
  expect(check(asked(), answered(read(), failed, `It has "Everything we decided in the long autumn", and the clearest line is "${LISBON}".`))).toEqual([LISBON]);
});

test("a request to write something is not a request for quotes", () => {
  const text = `Sure:\n\n> ${LISBON}, and you are all coming along.`;
  expect(after(text, "Draft a message to the team about the move")).toEqual([]);
  expect(after(text, "Can you write me a short toast?")).toEqual([]);
  const titles = '- "What a harbour taught me about software"\n- "Small apps for small places by the sea"';
  expect(after(`Title ideas:\n\n${titles}`, "What could the post be called?")).toEqual([]);
  expect(after(`Here you go:\n\n${titles}`, "Give me some titles for a post about it")).toEqual([]);
  for (const q of ["What did I write about the move?", "Quote what I said about the move", "What did Dana say?"]) expect(after(text, q), q).toHaveLength(1);

  const line = `**Pitch:** "Book a berth without the usual phone call this year."`;
  for (const q of ["Make a one-line pitch", "Write Dana an email about it", "Turn this into a tweet", "Please reply to Dana", "Fix the grammar of my note", "Could you write to Dana?"])
    expect(after(line, q), q).toEqual([]);
  for (const q of ["What is the plan?", "What did I write about a pitch?", "Did I write a plan?"]) expect(after(line, q), q).toHaveLength(1);
});

test("a long answer full of quotation marks, and odd notes, are checked in reasonable time", () => {
  const start = performance.now();
  const text = `It's "${LISBON}" and 'a stray one, the users' own [1]. You wrote *something* (${HARBOUR}).\n`.repeat(1000) + '"'.repeat(3000);
  expect(check(asked(), answered(read("[[".repeat(20_000) + "<a ".repeat(20_000) + "1. - [ ] ".repeat(20_000) + note), text))).toEqual([LISBON]);
  expect(performance.now() - start).toBeLessThan(3000);
});

test.each([
  ["spaces", `> ${LISBON}${" ".repeat(50_000)}end\n> — ${HARBOUR}`],
  ["hyphens", `| Note | Quote |\n|${"-".repeat(50_000)}|---|\n| ${HARBOUR} | "${LISBON}" |`],
  ["dots", `You wrote "${LISBON}${".".repeat(50_000)}" (${HARBOUR}).`],
])("a model that got stuck on %s doesn't freeze the page", (_, text) => {
  const start = performance.now();
  expect(after(text)).toHaveLength(1);
  expect(performance.now() - start).toBeLessThan(1000);
});

test("a chat with 60 answers and 200,000 characters of notes is checked while it opens", () => {
  const messages = Array.from({ length: 60 }, (_, i) => [
    asked(),
    answered(read(note.repeat(3).slice(0, 3400), { path: `n${i}.md` }), `You wrote "We picked SQLite on the device" and "${LISBON}, year ${i}" (n${i}.md).`),
  ]).flat();
  const start = performance.now();
  const found = messages.map((_, i) => quotesNotFound(messages, i).length);
  expect(performance.now() - start).toBeLessThan(500); // about 40 ms on a laptop
  expect(found.reduce((a, b) => a + b)).toBe(60);
});

test("an answer is looked at once", () => {
  const messages = [asked(), answered(read(), `You wrote "${LISBON}".`)];
  const first = quotesNotFound(messages, 1);
  expect(quotesNotFound([...messages], 1)).toBe(first);
});

test("odd saved chats don't break it", () => {
  const odd = [null, 7, "odd", [], {}, [null], [7], [{ path: 7 }], { hits: [null] }, { notes: [null, 7] }, { path: "a.md", content: 7 }];
  for (const tool of ["search_notes", "search_vault", "find_exact", "list_notes", "read_note", "related_notes", "other"])
    for (const output of odd) for (const input of [undefined, null, 7, "x", { tags: [null, "a"] }]) expect(check(answered(done(tool, output, input), `You wrote "${LISBON}".`))).toEqual([LISBON]);
});
