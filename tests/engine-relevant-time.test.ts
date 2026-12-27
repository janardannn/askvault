/** Questions about days and periods, to a journal of three years. */
import { afterAll, expect, test, vi } from "vitest";
import { understand } from "@/lib/engine/relevant";
import { engineFor } from "./engine-fakes";

const NOW = new Date(2026, 11, 28, 12); // Monday
const two = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const files: Record<string, string> = {};
const LINES = ["Walked by the river.", "Fixed the bike.", "Rain all day.", "Cooked lentils.", "The meeting ran long.", "Read forty pages.", "Climbing gym.", "Called the bank."];
let i = 0;
for (const d = new Date(2024, 0, 1); d <= NOW; d.setDate(d.getDate() + 1), i++) {
  if (i % 9 === 4) continue; // days without a note
  files[`Journal/${d.getFullYear()}/${iso(d)}.md`] = `# ${iso(d)}\n\n${LINES[i % 8]} ${i % 5 === 0 ? "Went running with Tom." : ""} ${i % 13 === 0 ? "Coffee with Mira." : ""}\n`;
}
const T = ["kernel", "docker", "postgres", "react", "nginx"];
for (let k = 0; k < 100; k++) files[`Tech/${T[k % 5]} ${k}.md`] = `---\ndate: ${2024 + (k % 3)}-${two(1 + (k % 12))}-10\n---\n# ${T[k % 5]} guide ${k}\n\nSet the read option. Version 1.${k}.2024 has it.\n`;
async function make(f = files, now = NOW) { vi.setSystemTime(now); return (await engineFor(f)).engine; }
async function ask(e: Awaited<ReturnType<typeof make>>, q: string) {
  const r = await e.relevant(q);
  return { ticked: r.filter((n) => n.likely).map((n) => n.path), listed: r.filter((n) => !n.likely).map((n) => n.path) };
}
afterAll(() => void vi.useRealTimers());
const n = (date: string, text: string) => `---\ndate: ${date}\n---\n${text}\n`;
const journal = Object.fromEntries(Object.entries(files).filter(([p]) => p.startsWith("Journal/")));
const days = (from: string, to: string) => Object.keys(journal).filter((p) => p.slice(13, 23) >= from && p.slice(13, 23) <= to).sort();
const ticks = async (q: string, want: string[], f = journal, now = NOW) => { const r = await ask(await make(f, now), q); expect([...r.ticked].sort().map((p) => p.replace("Journal/", "")), q).toEqual([...want].sort().map((p) => p.replace("Journal/", ""))); };

test("a period between days that have a note with that name", async () => {
  await ticks("Summarise my journal since 2026-12-01", days("2026-12-01", "9"));
});
test("from one day to another", () => ticks("Summarise my journal from 2026-12-01 to 2026-12-15", days("2026-12-01", "2026-12-15")));
test("a month that has a review with that name", async () => {
  const r = await ask(await make({ ...journal, "Reviews/November 2026.md": "Monthly review." }), "Summarise my journal from November 2026");
  expect(r.ticked).toEqual(expect.arrayContaining(days("2026-11-01", "2026-11-31")));
});
test("since last month", () => ticks("Summarise my journal since last month", days("2026-11-01", "9")));
test("since the start of 2026", () => ticks("Summarise my journal since the start of 2026", days("2026-01-01", "9")));
test("until yesterday", () => ticks("Summarise my journal until yesterday", days("0", "2026-12-27")));
test("from March 2025 until now", () => ticks("Summarise my journal from March 2025 until now", days("2025-03-01", "9")));
test("March and April 2025", () => ticks("Summarise my journal in March and April 2025", days("2025-03-01", "2025-04-31")));
test("15 and 16 March 2025", () => ticks("What did I do on 15 and 16 March 2025?", days("2025-03-15", "2025-03-16")));
test("January and February", () => ticks("What did I do in January and February?", days("2026-01-01", "2026-02-31")));
test("between 2 and 4 March", () => ticks("What did I do between 2 and 4 March 2025?", days("2025-03-02", "2025-03-04")));
test("in 2024 and 2025", () => ticks("What did I write in my journal in 2024 and 2025?", days("2024-01-01", "2025-12-31")));
test("over the last year", async () => {
  const r = await ask(await make(journal), "What did I write in my journal over the last year?");
  expect(r.ticked).toEqual(expect.arrayContaining(days("2026-01-01", "2026-12-28")));
});
test("in the last week, on a Sunday", async () => {
  const r = await ask(await make(journal, new Date(2026, 11, 27, 12)), "What did I do in the last week?");
  expect(r.ticked).toEqual(expect.arrayContaining(days("2026-12-21", "2026-12-27")));
});
test("the day before yesterday", () => ticks("Read my journal entry from the day before yesterday", days("2026-12-26", "2026-12-26")));

const small = { "Trips/Rome plan.md": n("2026-04-02", "Rome trip: flights booked, pack light."), "Trips/Rome budget.md": n("2026-04-11", "The Rome trip should cost 900 euros."), "Home/Boiler.md": n("2026-05-03", "The boiler needs one bar of pressure."), "Work/Hiring.md": n("2026-05-12", "Two interviews."), "Health/Dentist.md": n("2026-05-20", "Next check in half a year."), "Health/Back pain.md": n("2026-02-11", "Lifting with a round back hurts."), "History/Attacks.md": n("2025-09-11", "Watched a film about 9/11."), "Planes.md": n("2025-01-11", "The 747 is beautiful.") };
test("an event in a month", async () => {
  const r = await ask(await make(small), "What do I need for the Rome trip in May?");
  expect(r.ticked.filter((p) => !p.startsWith("Trips/"))).toEqual([]);
});
test("'this may' isn't a month", () => ticks("Do my notes say why this may hurt my back?", ["Health/Back pain.md"], small));
test("a day without a note", async () => {
  const f = Object.fromEntries(Object.entries(journal).filter(([p]) => p.includes("2026-")));
  expect(f["Journal/2026/2026-10-18.md"]).toBeUndefined();
  await ticks("Read my journal entry from 18 October 2026", [], f);
});
test("a note in the folder of that year", async () => {
  const r = await ask(await make({ ...journal, "Journal/2025/Lisbon weekend.md": "Tiles and trams." }), "Summarise my journal from 2025"); // modified in 2023
  expect([...r.ticked, ...r.listed]).toContain("Journal/2025/Lisbon weekend.md");
});
test("how long the answer should be", () => ticks("Summarise my journal in 2000 words", Object.keys(journal)));
test("also with a month", () => ticks("Summarise my journal from March 2025 in 200 words", days("2025-03-01", "2025-03-31")));
test("other ways to say when", async () => {
  await ticks("What did I do last weekend?", days("2026-12-26", "2026-12-27"));
});
test("three days ago", () => ticks("Read my journal entry from 3 days ago", days("2026-12-25", "2026-12-25")));
test("a weekday", () => ticks("Read Friday's journal entry", days("2026-12-25", "2026-12-25")));
test("a number as a word", () => ticks("What did I do in the last ten days?", days("2026-12-18", "2026-12-28")));
test("a short date", () => ticks("Read my journal entry from 15/3/25", days("2025-03-15", "2025-03-15")));
test("a subject in numbers", () => ticks("What did I write about 9/11?", ["History/Attacks.md"], small));
test("a number of three digits", () => ticks("What do I think about the 747?", ["Planes.md"], small));
test("a long text that says journal ten times", () => {
  const w = "Yesterday I walked along the river and thought about the move to the coast, which still feels far away. Then I called the bank and cooked lentils for dinner while it rained. ".split(" ");
  let q = "Please read this and tell me what it means: ";
  for (let k = 1; q.length < 20000; k++) q += w[k % w.length] + (k % 340 ? " " : " in my journal ");
  const start = process.hrtime.bigint();
  understand(q, ["Journal"], NOW);
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  expect(ms).toBeLessThan(200);
});
test("no more words than MOST_WORDS are looked up", () => {
  const q = Array.from({ length: 200 }, (_, i) => `subject${i}`).join(", ");
  expect(understand(q, [], NOW).topics.flatMap((t) => t.words).length).toBeLessThanOrEqual(24);
});
test("nor the same one again and again", () => expect(understand("coffee, docker. ".repeat(50), [], NOW).topics.length).toBeLessThanOrEqual(24));
test("Japanese with a number or a Latin word", () => ticks("Dockerの設定について", ["技術/Docker.md"], { "技術/Docker.md": n("2025-01-02", "コンテナの設定。"), "技術/Rocket.md": n("2025-01-02", "ロケット"), "English/Rock docks.md": n("2024-01-02", "The dock and the rock."), "English/Ackerman.md": n("2024-01-02", "Docks were blocked, checker worked.") }));
test("unclosed brackets", async () => {
  const e = await make({ "a.md": "The bank." });
  const start = process.hrtime.bigint();
  await e.relevant("[[a ".repeat(750));
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  expect(ms).toBeLessThan(200);
});
test("a name with 'may' in it", async () => {
  const r = await ask(await make({ ...journal, "Things I may want to read.md": n("2026-02-20", "A list.") }), "What did I do in May?");
  expect(r.ticked).not.toContain("Things I may want to read.md");
});
test("one word of two is the name of a small folder", async () => {
  const f = { "Remote.md": "Remote work is great, no commute.", "Remote 2.md": "Remote work gets lonely.", "Work/Taxes.md": "Send the forms.", "Work/Hiring.md": "Two interviews.", "Work/Launch.md": "A landing page.", "Home/Boiler.md": "One bar.", "Home/Winter.md": "Cold." };
  await ticks("What do I think about remote work?", ["Remote.md", "Remote 2.md"], f);
});
