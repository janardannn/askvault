/** `npm run eval`: how often does each kind of search find the right note? Only made-up notes are used. */

import { existsSync } from "node:fs";
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { expect, test } from "vitest";
import { EngineCore } from "@/lib/engine/core";
import type { EngineConfig } from "@/lib/engine/protocol";
import { FakeFolder } from "../tests/fake-vault";
import { oldSearch, oldSearchWithRetries } from "./old-search";
import { questions, type Question } from "./questions";
import vault from "./vault";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const apiKey = process.env.OPENROUTER_API_KEY;
const model = process.env.EMBED_MODEL || "openai/text-embedding-3-small";
// OpenRouter's names for the companies that may receive the made-up notes
const providers = (process.env.EMBED_PROVIDERS || model.split("/")[0]).split(",");

type Method = (q: Question) => string[] | Promise<string[]>;
const sqlite3 = await sqlite3InitModule();

async function engineWith(embedding: EngineConfig["embedding"]): Promise<Method> {
  const engine = new EngineCore({ db: new sqlite3.oo1.DB(":memory:"), root: new FakeFolder(vault).handle });
  await engine.configure({ excluded: [], embedding });
  await engine.sync();
  await engine.settled();
  const status = await engine.status();
  if (status.state !== "idle") throw new Error(status.message);
  return async (q) =>
    q.from
      ? (await engine.related(q.from, 10)).map((n) => n.path)
      : [...new Set((await engine.search(q.ask, { filters: q.filters, limit: 1000 })).map((h) => h.path))];
}

test("the questions are fair", async () => {
  const keyword = await engineWith(null);
  expect(Object.keys(vault).length).toBeGreaterThanOrEqual(60);
  expect(questions).toHaveLength(40);
  for (const q of questions) {
    for (const path of [...q.right, ...(q.from ? [q.from] : [])]) expect(vault).toHaveProperty([path]);
    // reworded means no word in common, so matching words alone can never find it
    if (q.kind === "reworded") for (const path of await keyword(q)) expect(q.right, q.ask).not.toContain(path);
  }
});

test("quality of search", async () => {
  const methods: [string, Method][] = [
    ["old search", (q) => oldSearch(vault, q.ask)],
    ["old, word by word", (q) => oldSearchWithRetries(vault, q.ask)],
    ["keyword only", await engineWith(null)],
  ];
  if (apiKey) methods.push(["combined", await engineWith({ apiKey, model, providers, allowTraining: false })]);

  const kinds = [...new Set(questions.map((q) => q.kind))];
  const table: string[][] = [["", "questions", ...methods.map(([name]) => name)]];
  const missed: string[] = [];
  const cell = (hits: number[], total: number) => hits.map((h) => `${Math.round((h / total) * 100)}%`.padStart(4)).join(" /");
  const sums = methods.map(() => [0, 0]);
  for (const kind of kinds) {
    const group = questions.filter((q) => q.kind === kind);
    const row = [kind, String(group.length)];
    for (const [i, [name, search]] of methods.entries()) {
      const hits = [0, 0];
      for (const q of group) {
        const found = await search(q);
        const at = found.findIndex((p) => q.right.includes(p));
        if (!q.right.length) hits[0] += found.length ? 0 : 1;
        else if (at === 0) hits[0]++;
        if (at >= 0 && at < 10) hits[1]++;
        if (q.right.length && (at < 0 || at >= 10) && i >= 2) missed.push(`${name}: ${q.ask}`);
      }
      if (kind === "no answer") row.push(`${cell(hits.slice(0, 1), group.length)} empty`);
      else {
        row.push(cell(hits, group.length));
        sums[i] = sums[i].map((s, j) => s + hits[j]);
      }
    }
    table.push(row);
  }
  const answerable = questions.filter((q) => q.right.length).length;
  table.push(["all with an answer", String(answerable), ...sums.map((s) => cell(s, answerable))]);

  const widths = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)));
  console.log(`\nRight note first / in the top 10, ${Object.keys(vault).length} notes\n`);
  for (const row of table) console.log(row.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join("   "));
  console.log(
    apiKey
      ? `\nCombined used ${model}.`
      : "\nCombined was skipped: it needs OPENROUTER_API_KEY in the environment or in .env.local.",
  );
  if (missed.length) console.log(`\nNot in the top 10:\n${missed.map((m) => "  " + m).join("\n")}`);
});
