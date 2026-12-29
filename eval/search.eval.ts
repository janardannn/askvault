/** `npm run eval`: how often does each kind of search find the right note? Only made-up notes are used. */

import { existsSync } from "node:fs";
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { expect, test } from "vitest";
import { OPENROUTER } from "@/lib/api";
import { EngineCore } from "@/lib/engine/core";
import { parseNote } from "@/lib/engine/parse";
import type { EngineConfig } from "@/lib/engine/protocol";
import { FakeFolder } from "../tests/fake-vault";
import { bodyOf } from "../tests/helpers";
import { asking, measureKinds, together, TOP, type Method, type Tally } from "./measure";
import { oldSearch, oldSearchWithRetries } from "./old-search";
import { questions } from "./questions";
import vault from "./vault";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const { env } = process;
const apiKey = env.OPENROUTER_API_KEY;
const names = (list: string) => list.split(",").map((s) => s.trim());
const model = env.EMBED_MODEL || "openai/text-embedding-3-small";
// OpenRouter's names for the companies that may receive the made-up notes
const providers = names(env.EMBED_PROVIDERS || model.split("/")[0]);
const rerankModel = env.RERANK_MODEL || "mongodb/rerank-3-lite";
const rerankProviders = names(env.RERANK_PROVIDERS || (rerankModel.startsWith("mongodb/") ? "voyageai" : rerankModel.split("/")[0]));

const sqlite3 = await sqlite3InitModule();

async function engineWith(config: Omit<EngineConfig, "excluded">): Promise<EngineCore> {
  const engine = new EngineCore({ db: new sqlite3.oo1.DB(":memory:"), root: new FakeFolder(vault).handle });
  await engine.configure({ excluded: [], ...config });
  await engine.sync();
  await engine.settled();
  const status = await engine.status();
  if (status.state !== "idle") throw new Error(status.message);
  return engine;
}

/** Stands in for askvault's server, which has the key and passes requests on. */
function withKey(key: string) {
  const plain = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (!String(url).startsWith(OPENROUTER)) return plain(url, init);
    const body = JSON.stringify(await bodyOf(init));
    return plain(`https://openrouter.ai/api/v1${String(url).slice(OPENROUTER.length)}`, { ...init, body, headers: { "content-type": "application/json", authorization: `Bearer ${key}` } });
  };
}

/** A failed rerank request keeps the usual order without a word, which would make its column say nothing about the model. */
function countReranks() {
  const seen = { asked: 0, answered: 0 };
  const plain = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith("/rerank")) return plain(url, init);
    seen.asked++;
    const res = await plain(url, init);
    if (res.ok) seen.answered++;
    return res;
  };
  return seen;
}

function print(title: string, table: string[][]) {
  const widths = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)));
  console.log(`\n${title}\n`);
  for (const row of table) console.log(row.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join("   "));
}

const words = (text: string): string[] => text.toLowerCase().match(/\p{L}+/gu) ?? [];

test("the questions are fair", async () => {
  const keyword = asking(await engineWith({ embedding: null }));
  expect(Object.keys(vault).length).toBeGreaterThanOrEqual(70);
  expect(questions).toHaveLength(46);
  for (const q of questions) {
    for (const path of [...q.right, ...(q.from ? [q.from] : [])]) expect(vault).toHaveProperty([path]);
    // no word in common, so matching words alone can never find it
    if (q.kind === "reworded" || q.kind === "only its name")
      for (const path of await keyword(q)) expect(q.right, q.ask).not.toContain(path);
    // and the text never says what the file is called, so its meaning alone can't find it either
    if (q.kind === "only its name")
      for (const path of q.right) {
        const { title, text } = parseNote(path, vault[path]);
        expect(path.endsWith(`/${title}.md`), path).toBe(true);
        expect(words(text).filter((w) => words(title).includes(w)), path).toEqual([]);
      }
  }
});

test("quality of search", async () => {
  const methods: [string, Method][] = [
    ["old search", (q) => oldSearch(vault, q.ask)],
    ["old, word by word", (q) => oldSearchWithRetries(vault, q.ask)],
    ["keyword only", asking(await engineWith({ embedding: null }))],
  ];
  if (apiKey) withKey(apiKey);
  const reranks = countReranks();
  let combined: EngineCore | undefined;
  if (apiKey) {
    const yes = { allowTraining: false };
    combined = await engineWith({ embedding: { ...yes, model, providers }, rerank: { ...yes, model: rerankModel, providers: rerankProviders } });
    methods.push(["combined", asking(combined)], ["and reranked", asking(combined, true)]);
  }

  const results = new Map<string, Map<string, Tally>>();
  for (const [name, search] of methods) {
    const kinds = await measureKinds(search, questions);
    results.set(name, new Map<string, Tally>([...kinds, ["all with an answer", together(kinds)]]));
  }
  const problem = (await combined?.status())?.rerankProblem;
  if (problem) throw new Error(problem);

  const rows = [...results.get("keyword only")!].map(([kind, { questions: n }]) => ({ kind, n }));
  const table = (cell: (t: Tally, kind: string) => string) => [
    ["", "questions", ...results.keys()],
    ...rows.map(({ kind, n }) => [kind, String(n), ...[...results.values()].map((kinds) => cell(kinds.get(kind)!, kind))]),
  ];
  const share = (n: number, of: number) => `${Math.round((n / of) * 100)}%`.padStart(4);
  print(
    `Right note first / in the top ${TOP}, ${Object.keys(vault).length} notes`,
    table((t, kind) => (kind === "no answer" ? `${share(t.first, t.questions)} empty` : `${share(t.first, t.questions)} /${share(t.top, t.questions)}`)),
  );
  print(
    "Mean reciprocal rank: 1.00 when the right note always comes first, 0.50 when it is always second",
    table((t, kind) => (kind === "no answer" ? "" : (t.reciprocal / t.questions).toFixed(2))).filter(([kind]) => kind !== "no answer"),
  );
  console.log(
    apiKey
      ? `\nCombined used ${model}. Reranking used ${rerankModel}.`
      : "\nCombined and reranked were skipped: they need OPENROUTER_API_KEY in the environment or in .env.local.",
  );
  const unanswered = reranks.asked - reranks.answered;
  if (unanswered) console.log(`${unanswered} of ${reranks.asked} rerank requests failed, so those questions kept the combined order. Run it again for a fair comparison.`);

  // the old searches are only there to compare with
  const missed = [...results].slice(2).flatMap(([name, kinds]) => kinds.get("all with an answer")!.missed.map((ask) => `  ${name}: ${ask}`));
  if (missed.length) console.log(`\nNot in the top ${TOP}:\n${missed.join("\n")}`);
  expect(results.size).toBe(methods.length);
});
