/** Many ways to ask, against a vault where most notes share words with every question. */
import { beforeAll, expect, test, vi } from "vitest";
import { engineFor } from "./engine-fakes";

/** The same "random" numbers every time. */
function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
}
const LINES = ["Walked by the river after lunch.", "Fixed the bike and cleaned the flat.", "It's been raining all day, so I stayed in.", "Cooked lentils, watched a film.", "The meeting ran long and I was tired.", "Read forty pages before bed.", "Went to the climbing gym and it went well.", "Called the bank about the card.", "Bought coffee and bread.", "Best day in a while, I didn't want it to end."];
const T = ["kernel", "docker", "postgres", "react", "nginx", "redis", "kafka", "webpack", "oauth", "graphql"];
const files: Record<string, string> = {}, mira = new Set<string>(), tom = new Set<string>(), coffee = new Set<string>();
const r = rng(11), F = "Journal";
for (let i = 0; i < 400; i++) {
  const t = new Date(2025, 0, 1 + i), d = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`, p = `${F}/${d}.md`;
  const pick = () => LINES[Math.floor(r() * LINES.length)]; let x = `# ${d}\n\n${pick()} `;
  if (r() < 0.3) { x += "Mira came over and we talked about the move. "; mira.add(p); }
  if (r() < 0.55) { x += "Lunch with Tom. "; tom.add(p); }
  x += `\n\n## Evening\n\n${pick()} `;
  if (i < 4) x += "I still wonder how that happened. ";
  if (i > 390 && i < 394) x += "Two people were arguing on the tram. ";
  if (i % 40 === 0) { x += "Slept badly, woke at five. "; }
  files[p] = x + "\n"; if (/coffee/.test(x)) coffee.add(p);
}
for (let i = 0; i < 100; i++) files[`Tech/${T[i % 10]} ${i}.md`] = `# ${T[i % 10]} guide ${i}\n\nSet the read option before the open step.\n\n## Setup\n\nCheck the ${T[(i + 4) % 10]} output. Best to keep it's defaults. How that works is in the manual.\n`;
Object.assign(files, {
  "Work/Pricing.md": "# Pricing\n\nBerths should cost 14 euros. Still open: long boats.", "Work/Hiring.md": "# Hiring\n\nTwo interviews. Still open: who decides.", "Work/Board meeting.md": "# Board meeting\n\nAgreed on the berth price of 14 euros.", "Work/Roadmap 2026.md": "# Roadmap 2026\n\nOffline sync first.",
  "Health/Sleep log.md": "# Sleep log\n\nMonday six hours, Tuesday five.", "Health/Sleep and coffee.md": "# Sleep and coffee\n\nNo coffee after two helps.", "Health/Drinking less.md": "# Drinking less\n\nWithout alcohol I sleep through the night.", "Habits/Journaling.md": "# Journaling\n\nWriting every day keeps me honest.",
  "Travel/Norway/Day one.md": "# Day one\n\nThe train to the fjord was late.", "Travel/Norway/Day two.md": "# Day two\n\nRain, and a wonderful waffle.", "People/Mira.md": "# Mira\n\nBirthday 4 May. Likes ferries and dislikes phone calls.", "Ideas/Ideas.md": "# Ideas\n\nA tool library for the street.", "Travel policy.md": "# Travel policy\n\nBook late trains only when needed.", "Home/Heating.md": "# Boiler\n\nThe heating needs one bar of pressure.", "Home/Winter.md": "# Winter\n\nThe heating was off twice.",
  "Meeting Notes/Alpha.md": "# Alpha\n\nBudget agreed.", "Meeting Notes/Beta.md": "# Beta\n\nBudget postponed, ask Mira.",
});
const J = (p: string) => p.startsWith("Journal/");
const inDays = (a: string, b: string) => Object.keys(files).filter((p) => J(p) && p.slice(8, 18) >= a && p.slice(8, 18) <= b);
type Want = Iterable<string> | "none";
const Q: [string, Want][] = [
  ["What happened with Mira?", [...mira, "People/Mira.md", "Meeting Notes/Beta.md"]], ["What did Mira and I argue about?", [...mira, "People/Mira.md"]], ["what did mira and i argue about", [...mira]], ["How did things go with Mira?", mira], ["What happened with Tom?", tom], ["When did I last meet Mira?", mira],
  ["What happened between me and Mira last year?", [...mira].filter((p) => p.includes("2025"))], ["What does Mira like?", [...mira, "People/Mira.md"]], ["What doesn't Mira like?", [...mira, "People/Mira.md"]],
  ["I want to understand whether alcohol, coffee, exercise, screens, stress, late dinners or the bedroom temperature affect how well I sleep, and what I could try next", ["Health/Sleep and coffee.md", "Health/Drinking less.md", "Health/Sleep log.md"]],
  ["How well do I sleep?", ["Health/Sleep log.md", "Health/Sleep and coffee.md", "Health/Drinking less.md"]], ["What's my latest journal entry about?", ["Journal/2026-02-04.md"]], ["What is my latest journal entry about?", ["Journal/2026-02-04.md"]], ["What’s open in my work notes?", Object.keys(files).filter((p) => p.startsWith("Work/"))], ["What is open in my work notes?", Object.keys(files).filter((p) => p.startsWith("Work/"))],
  ["Summarise my journal from 1 March to 15 March 2025", inDays("2025-03-01", "2025-03-15")], ["What did I do between 1 March and 15 March 2025?", inDays("2025-03-01", "2025-03-15")], ["Summarise my journal from March 2025", inDays("2025-03-01", "2025-03-31")], ["Read my journal entry from 15/03/2025 and explain it", inDays("2025-03-15", "2025-03-15")],
  ["What did I write in my last 5 journal entries?", inDays("2026-01-31", "2026-02-04")], ["What do my daily notes say about Mira?", mira], ["Summarise my journal", Object.keys(files).filter(J)], ["What do I think about journaling?", ["Habits/Journaling.md"]], ["Why did I start journaling?", ["Habits/Journaling.md"]],
  ["What are the 10 best ideas I had?", ["Ideas/Ideas.md"]], ["What are my best practices for deploying?", "none"], ["How have I changed over the years?", "none"], ["What do I think about writing?", ["Habits/Journaling.md"]], ["What did we do in Norway?", ["Travel/Norway/Day one.md", "Travel/Norway/Day two.md"]],
  ["What did we agree on the berth price?", ["Work/Pricing.md", "Work/Board meeting.md"]], ["Summarise my meeting notes", ["Meeting Notes/Alpha.md", "Meeting Notes/Beta.md"]], ["What do my meeting notes say about the budget?", ["Meeting Notes/Alpha.md", "Meeting Notes/Beta.md"]], ["How does the heating work?", ["Home/Heating.md", "Home/Winter.md"]],
  ["What do I know about kafka and redis?", Object.keys(files).filter((p) => /kafka|redis/i.test(files[p]))], ["explain docker 21", ["Tech/docker 21.md"]], ["What is on the roadmap for 2026?", ["Work/Roadmap 2026.md"]], ["what have I said about coffee", coffee], ["Read [[Sleep log]] and tell me what stands out", ["Health/Sleep log.md"]], ["What did I write about Mira in March 2025?", [...mira].filter((p) => p.includes("2025-03"))],
  ["explain the note about Mira", "none"], ["What did Mira think of the climbing gym?", [...mira].filter((p) => files[p].includes("climbing gym"))], ["What are my plans for the summer?", "none"], ["Was habe ich über Mira geschrieben?", mira],
];
let engine: Awaited<ReturnType<typeof engineFor>>["engine"];
beforeAll(async () => {
  vi.setSystemTime(new Date(2026, 1, 4, 12));
  engine = (await engineFor(files)).engine;
  return () => vi.useRealTimers();
});

test.each(Q)("%s", async (question, want) => {
  const found = await engine.relevant(question);
  const ticked = found.filter((n) => n.likely).map((n) => n.path);
  if (want === "none") return expect(ticked).toEqual([]);
  const right = [...want];
  expect(right.filter((p) => !ticked.includes(p))).toEqual([]);
  const extra = ticked.filter((p) => !right.includes(p));
  expect(extra.length, extra.slice(0, 5).join(", ")).toBeLessThanOrEqual(Math.max(3, right.length * 0.2));
});
