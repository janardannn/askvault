/** Everyday questions to vaults of a realistic size, where most notes have nothing to do with them. */
import { beforeAll, expect, test, vi } from "vitest";
import { engineFor } from "./engine-fakes";
import { consultant, developer, parent, student, type Files } from "./made-up-vaults";

const EXTRA: Files = {
  "Life/Year in review.md": "# Year in review\n\nWe moved house and I changed jobs.", "Life/Things to do.md": "# Things to do\n\nVisit the lighthouse.", "Life/Progress.md": "# Progress\n\nTwo steps forward.",
  "People/Will.md": "# Will\n\nPlays the cello. Allergic to nuts.", "People/May.md": "# May\n\nNeighbour, has a spare key.", "Travel/US 2023/Boston.md": "# Boston\n\nThe US road trip ended here.",
  "Articles/Bees.md": "---\ntags: [to-read]\n---\n# A long piece on bees\n\nSaved for later.", "Articles/Trams.md": "---\ntags: [to-read]\n---\n# Trams in Lisbon\n\nSaved.", "Articles/Lawyer.md": "---\ntags: [important]\n---\n# The lawyer\n\nHas a copy.",
};
for (let i = 0; i < 25; i++) EXTRA[`Journal/2026/12/2026-12-${String(i + 1).padStart(2, "0")}.md`] = `# 2026-12-${String(i + 1).padStart(2, "0")}\n\n${i % 3 ? "Quiet day." : "Lunch with Will, he played me a new piece."}\n`;
const P: Files = { ...parent(), ...EXTRA }, C = consultant(), D = developer(), S = student();
type E = Awaited<ReturnType<typeof engineFor>>["engine"];
let p: E, c: E, d: E, s: E;
beforeAll(async () => {
  vi.setSystemTime(new Date(2026, 11, 28, 12));
  [p, c, d, s] = await Promise.all([P, C, D, S].map(async (f) => (await engineFor(f)).engine));
  return () => vi.useRealTimers();
});
async function look(e: E, files: Files, q: string, want: (path: string, text: string) => boolean) {
  const found = await e.relevant(q);
  const right = Object.keys(files).filter((x) => want(x, files[x]));
  const ticked = found.filter((n) => n.likely).map((n) => n.path);
  const r = { want: right.length, ticked: ticked.length, listed: found.length, rightTicked: right.filter((x) => ticked.includes(x)).length, hidden: right.filter((x) => !found.some((n) => n.path === x)).length, unrelated: ticked.filter((x) => !right.includes(x)).length };
  return r;
}
const path = (x: string) => (q: string) => q === x;
const text = (x: RegExp) => (_: string, t: string) => x.test(t);
const both = (...x: RegExp[]) => (q: string, t: string) => x.every((r) => r.test(q + "\n" + t));

test("a note whose whole name is made of everyday words is not hidden", async () => {
  for (const [q, w] of [["What's on my reading list?", "Books/Reading list.md"], ["explain the note Reading list", "Books/Reading list.md"], ["read my year in review", "Life/Year in review.md"], ["read my note Things to do", "Life/Things to do.md"], ["read my Progress note", "Life/Progress.md"]])
    expect.soft((await look(p, P, q, path(w))).hidden, q).toBe(0);
});
test("Go, Will, May and the US are not hidden", async () => {
  expect.soft((await look(d, D, "What do I know about Go?", (q) => q.startsWith("TIL/Go/"))).hidden).toBe(0);
  for (const q of ["What did Will say?", "When did I last see Will?", "What happened with Will?"]) expect.soft((await look(p, P, q, text(/\bWill\b/))).hidden, q).toBe(0);
  expect.soft((await look(p, P, "When did I last see May?", path("People/May.md"))).hidden).toBe(0);
  expect.soft((await look(p, P, "What did we do in the US?", path("Travel/US 2023/Boston.md"))).hidden).toBe(0);
});
test("a tag that is asked for", async () => {
  for (const [q, t] of [["#to-read", /to-read/], ["notes tagged #to-read", /to-read/], ["notes tagged #important", /important/], ["everything tagged to-read", /to-read/]] as const) {
    const r = await look(p, P, q, text(t));
    expect.soft(r.hidden, q).toBe(0);
    expect.soft(r.unrelated, q).toBeLessThan(5);
  }
});
test("one note asked for by its one-word name is ticked", async () => {
  for (const [q, w] of [["read my note Boiler", "House/Boiler.md"], ["Explain my Migraines note", "Health/Migraines.md"], ["read the note Daniel", "People/Daniel.md"], ["read the note Sleep and explain it", "Health/Sleep.md"], ["Summarise the Mum note", "People/Mum.md"]])
    expect.soft((await look(p, P, q, path(w))).rightTicked, q).toBe(1);
});
test("an everyday word that is in no note doesn't untick the subject", async () => {
  for (const q of ["what are the biggest problems at nordbank", "catch me up on nordbank", "give me an overview of nordbank", "hows the relationship with nordbank", "what mistakes did i make with nordbank"]) {
    const r = await look(c, C, q, both(/nordbank/i));
    expect.soft(r.rightTicked, q).toBeGreaterThan(r.want / 2);
  }
  for (const [q, x] of [["How has my relationship with my mum changed?", /\bmum\b/i], ["Do my migraines have a pattern?", /migraine/i], ["hi can you please tell me about daniel", /daniel/i], ["how much do we spend on groceries", /groceries \d/i]] as const) {
    const r = await look(p, P, q, both(x));
    expect.soft(r.rightTicked, q).toBeGreaterThan(r.want / 2);
  }
});
test("a subject of two words doesn't tick notes named after one of them", async () => {
  for (const [q, a, b] of [["postgres migrations", /postgres/i, /migrations/i], ["What do I know about Kafka retries?", /kafka/i, /retries/i], ["summarise my notes on docker caching", /docker/i, /caching/i]] as const) {
    const r = await look(d, D, q, both(a, b));
    expect.soft(r.unrelated, q).toBeLessThanOrEqual(r.want);
  }
  const r = await look(s, S, "compare the methods of my papers on REM sleep", both(/rem sleep/i));
  expect.soft(r.unrelated).toBeLessThanOrEqual(r.want);
});
test("a question about one client doesn't tick the others", async () => {
  for (const [q, x] of [["Why did we postpone the launch at Castor?", /castor/i], ["Which workshop did we plan with the sales team at Bluefin?", /bluefin/i], ["What did we agree in the last Acme meeting?", /acme/i]] as const)
    expect.soft((await look(c, C, q, both(x))).unrelated, q).toBeLessThan(10);
});
test("two words that no note has together don't tick everything with the common one", async () => {
  expect.soft((await look(d, D, "how is my homelab set up", both(/homelab/i))).unrelated).toBeLessThan(10);
  expect.soft((await look(p, P, "What did the kitchen renovation cost?", both(/kitchen renovation/i))).unrelated).toBeLessThan(10);
});
test("two years side by side", async () => {
  for (const q of ["compare our 2024 and 2025 budget", "What changed between the 2024 and 2025 budgets?"]) expect.soft((await look(p, P, q, both(/Money\/Budget/))).unrelated, q).toBeLessThan(5);
  for (const [q, w] of [["compare my journal from 2024 and 2025", (x: string) => /^Journal\/202[45]/.test(x)], ["how many migraines did i have in 2025 compared to 2024", (x: string, t: string) => /^Journal\/202[45]/.test(x) && /migraine/i.test(t)]] as const) {
    const r = await look(p, P, q, w);
    expect.soft(r.rightTicked, q).toBeGreaterThan(r.want / 2);
  }
});
test("the journal, a folder or a month that is asked for is ticked", async () => {
  for (const [q, w] of [["what themes come up in my journal", (x: string) => x.startsWith("Journal/")], ["what are the recurring topics in my diary", (x: string) => x.startsWith("Journal/")], ["look for patterns in my journal entries from march 2025", (x: string) => x.startsWith("Journal/2025/03")]] as const) {
    const r = await look(p, P, q, w);
    expect.soft(r.rightTicked, q).toBeGreaterThan(r.want / 2);
  }
  vi.setSystemTime(new Date(2025, 11, 28, 12));
  const r = await look(d, D, "What did I work on in November?", (x) => x.startsWith("Log/2025-11"));
  vi.setSystemTime(new Date(2026, 11, 28, 12));
  expect.soft(r.rightTicked).toBeGreaterThan(r.want / 2);
});
test("the first or oldest entry", async () => {
  for (const [q, n] of [["what did I write in my first journal entry?", 1], ["my oldest journal entry", 1], ["my first 3 journal entries", 3]] as const) {
    const r = await look(p, P, q, (x) => ["2024-01-03", "2024-01-04", "2024-01-06"].slice(0, n).some((y) => x.endsWith(`${y}.md`)));
    expect.soft(r.rightTicked, q).toBe(n);
    expect.soft(r.unrelated, q).toBe(0);
  }
});
test("the last meeting is one note", async () => {
  for (const [q, x] of [["what happened in my last meeting with Acme", "Acme"], ["last bluefin meeting", "Bluefin"], ["the last 3 meetings with Helio", "Helio"]] as const) {
    const r = await look(c, C, q, (y) => y.startsWith(`Clients/${x}/Meetings/`));
    expect.soft(r.ticked, q).toBeLessThan(10);
  }
});
test("a quarter", async () => {
  const r = await look(c, C, "Summarise my meetings with Acme in Q1 2025", (x) => /Acme\/Meetings\/2025-0[123]/.test(x));
  expect.soft(r.unrelated).toBeLessThan(10);
  expect.soft((await look(c, C, "q2 2025 meetings", (x) => /Meetings\/2025-0[456]/.test(x))).rightTicked).toBeGreaterThan(20);
});
test("a folder by its path", async () => {
  for (const [q, w] of [["summarise the folder Kids/Leo", "Kids/Leo/"], ["everything in Travel/Norway 2025", "Travel/Norway 2025/"]]) expect.soft((await look(p, P, q, (x) => x.startsWith(w))).unrelated, q).toBe(0);
});

/** X is the subject. */
const PHRASES = `what are the biggest problems with X|hows X going|give me an overview of X|write a summary of X|whats the status of X|give me a timeline of X|what is the relationship with X like|any updates on X|what are the main points about X|key takeaways from X|pros and cons of X|what lessons did i learn from X|what are my concerns about X|what was the outcome of X|whats the deal with X|catch me up on X|brief me on X|fill me in on X|walk me through X|how did X start|what worries me about X|what do i like about X|what frustrates me about X|am i happy with X|pull together everything on X|dig up everything about X|collect everything about X|gather my notes on X|list all mentions of X|how many times did i mention X|what patterns are there with X|do you see any trends with X|what insights do i have on X|what should i do about X|is X worth it|why am i struggling with X|whats my history with X|what role does X play in my life|how important is X to me|give me a report on X|deep dive into X|what questions do i still have about X|hey claude what do my notes say about X|hi can you please tell me about X|please summarise X for me|what advice would you give me about X|what mistakes did i make with X|highlights of X|tldr X|recap X|whats new with X|how does X make me feel|whats the story with X|what does everybody say about X|how have my feelings about X evolved|how has my attitude towards X shifted|how did my relationship with X develop|what can i improve about X|how can i get better at dealing with X|write me a detailed report about X with quotes|go through all my notes and tell me about X|check my notes for X|search for X|look up X|which notes talk about X|where do i mention X|when did X first come up|have i ever written about X|remind me about X|whats my take on X|what do i actually think of X|be honest, is X good for me|whats going well with X and what isnt|in a nutshell, X|can u tell me abt X|pls summarize X thx|i need everything on X asap|how often do i complain about X|what keeps happening with X|describe my experience with X
  could you go through my notes on X and tell me what stands out|i want to understand X better|whats been happening with X lately|remind me what i decided on X|how do i really feel about X|was X a good idea|what would you recommend regarding X|is there anything i forgot about X|have i ever mentioned X|what are the open questions around X|give me the full story of X|tell me the story of X|dig into X|X|deep dive into X|what triggered X|who is involved in X|what do my notes reveal about X|which decisions did i make on X and why|X: what are the next actions|what have i tried for X so far|sum up X for me|whats the plan for X|how much time do i spend on X|what questions should i ask about X|how can i get better at X|make sense of X|connect the dots on X|how often does X come up|what surprised me about X|explain X like im five|should i worry about X|where do i stand with X|whats missing in my notes about X|list every mention of X|any red flags with X|how confident am i about X|what are the arguments for and against X|when did X begin|did X get better or worse
  im curious about X, what do we know|has X been going downhill|whats my take on X|what keeps coming back with X|how would you describe my view of X|did i ever regret X|what have others said about X|help me prepare a talk on X|what facts do i have on X|are there contradictions in my notes on X|whats the biggest lesson from X|turn my notes on X into an outline|what should i do next with X|how long have i been dealing with X|whats the connection between X and me|what does X cost me|which ideas do i have for X|what have i learned over time about X|does X help me at all|what do i keep forgetting about X|rate my progress with X|when do i usually mention X|write a blog post about X|draft an email about X|quiz me on X|translate my notes about X|make a table of everything about X|what am i avoiding with X|what motivates me about X|how serious is X|is X improving|what are the consequences of X|what changed since X|is there a link between X and my mood|how do i talk about X|what would i tell a friend about X|every single thing about X|all my notes on X, in order|what caused X|how can i fix X
  i keep struggling with X, any ideas|whats the state of X right now|what did i conclude about X|how much has X cost me so far|who can help me with X|what do i need to know about X before tomorrow|is there anything contradictory about X|which notes mention X|make me a cheat sheet on X|tell me honestly how X is going|how has X affected me|what are my rules for X|what happened to X|let's talk about X|how did i handle X in the past|what do i admire about X|why do i avoid X|whats the pattern behind X|do i write about X more than i used to|what was my first impression of X|compare what i said about X early on with now|what annoys me about X|did i follow through on X|what makes X hard|whats good about X|could X be the reason i feel tired|what would happen without X|summarize X in detail|give me ten bullet points on X|write a letter about X`.split(/\s*\|\s*|\n\s*/);
test("however it is asked, the notes about the subject are ticked", async () => {
  const lost: string[] = [];
  for (const [e, files, subject] of [[p, P, "migraines"], [c, C, "nordbank"], [d, D, "kubernetes"], [s, S, "caffeine"]] as const) {
    const about = new RegExp(subject.replace(/s$/, ""), "i");
    const right = Object.keys(files).filter((x) => about.test(x + files[x]));
    // every fourth phrase for each vault, so this stays quick
    for (const [i, phrase] of PHRASES.entries()) {
      if (i % 4 !== [p, c, d, s].indexOf(e)) continue;
      const ticked = new Set((await e.relevant(phrase.replaceAll("X", subject))).flatMap((n) => (n.likely ? [n.path] : [])));
      if (right.filter((x) => ticked.has(x)).length < right.length / 2) lost.push(`${phrase} (${subject})`);
    }
  }
  expect(lost.length, lost.join("\n")).toBeLessThan(PHRASES.length * 0.05);
});
test("a tag, a number or a name that is written out", async () => {
  const ticked = async (e: E, q: string) => (await e.relevant(q)).flatMap((n) => (n.likely ? [n.path] : [])).sort();
  expect.soft(await ticked(p, "notes with the tag baking")).toEqual(["Recipes/Banana bread.md", "Recipes/Mum's apple cake.md", "Recipes/Sourdough.md"]);
  expect.soft(await ticked(c, "the last two Acme meetings")).toHaveLength(2);
  expect.soft(await ticked(p, "my last three journal entries")).toHaveLength(3);
  expect.soft(await ticked(p, "What did we decide about the kitchen in our renovation?")).toEqual(["House/Kitchen renovation - decisions.md", "House/Kitchen renovation.md"]);
  expect.soft((await ticked(p, "Write a blog post about migraines")).length).toBeGreaterThan(20);
});
test("a feeling that no note from then names still means all of then", async () => {
  expect((await p.relevant("What was I worried about in Q1 2025?")).every((n) => n.likely)).toBe(true);
  // but not a thing that none of them mentions
  expect((await p.relevant("Which concerts did I go to in 2025?")).some((n) => n.likely)).toBe(false);
});
