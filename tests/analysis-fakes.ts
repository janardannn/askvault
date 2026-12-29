/** Stand-ins for thorough-mode tests: an engine over made-up notes, a scripted model and Chrome's locks. */
import { expect, vi } from "vitest";
import { createAnalysis } from "@/lib/analysis";
import { Unfinished, type Ask, type AskReply, type AskRequest } from "@/lib/analysis/ask";
import { isLocked } from "@/lib/analysis/lock";
import { priceOf, tokensOf } from "@/lib/analysis/plan";
import type { Analysis, NextStep, Report, Scope } from "@/lib/analysis/types";
import { refreshCatalog, resetCatalogForTests } from "@/lib/catalog";
import type { Engine, Filters, IndexStatus, NoteMeta } from "@/lib/engine/protocol";
import { recalled } from "@/lib/engine/recall";
import { getReport } from "@/lib/reports";
import { isLeftOut } from "@/lib/vault-browser";
import { desk } from "@/lib/desk";
import { serverInUse, startDesk } from "./fake-server";
import { freeModel, stubOpenRouter } from "./helpers";

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface MadeUpNote {
  text: string;
  date?: string;
  tags?: string[];
}

/** What the engine says once Chrome has lost the folder. */
export const GONE = "Chrome no longer has access to your notes folder.";

export function notesEngine(initial: Record<string, string | MadeUpNote>) {
  const notes = new Map<string, MadeUpNote>();
  const write = (path: string, note: string | MadeUpNote) => notes.set(path, typeof note === "string" ? { text: note } : note);
  Object.entries(initial).forEach(([p, n]) => write(p, n));

  const fake = {
    notes,
    write,
    reads: [] as string[],
    syncs: 0, // each may send changed notes out, when search by meaning is on
    searches: [] as { query: string; mode?: string; limit?: number }[],
    broken: new Set<string>(),
    maybe: new Set<string>(), // only weak matches, whatever the question is
    leftOut: [] as string[], // folders, as chosen in Settings
    state: "idle" as IndexStatus["state"],
    gone: false, // Chrome has lost the folder. What was read before can still be searched
    checkedAt: 1,
    pageLines: 40,
    engine: null as unknown as Engine,
  };
  const status = (): IndexStatus => ({
    state: fake.gone ? "error" : fake.state, notes: notes.size, sections: notes.size, embedded: 0, failed: [...fake.broken], updatedAt: fake.checkedAt,
    problem: fake.gone ? "folder" : undefined, message: fake.gone ? GONE : undefined,
  });
  const matching = (f: Filters) =>
    [...notes].filter(
      ([p, n]) =>
        !isLeftOut(p, fake.leftOut) &&
        (!f.folder || p.startsWith(`${f.folder}/`)) &&
        (f.tags ?? []).every((t) => n.tags?.includes(t)) &&
        (!f.after || (n.date ?? "2026-01-01") >= f.after) &&
        (!f.before || (n.date ?? "2026-01-01") <= f.before),
    );
  const meta = ([path, n]: [string, MadeUpNote]): NoteMeta => ({
    path, title: path.split("/").at(-1)!.replace(/\.md$/, ""), date: n.date ?? "2026-01-01",
    modifiedAt: "2026-01-01T00:00:00.000Z", sizeKB: n.text.length / 1024, tags: n.tags ?? [],
  });
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

  fake.engine = {
    configure: async () => {},
    sync: async () => (fake.syncs++, status()),
    rebuild: async () => status(),
    status: async () => status(),
    onStatus: () => () => {},
    setFolder: async () => status(),
    async search(query, opts = {}) {
      fake.searches.push({ query, mode: opts.mode, limit: opts.limit });
      const wanted = words(query);
      return matching(opts.filters ?? {})
        .map((entry) => {
          const own = words(`${entry[0]} ${entry[1].text}`);
          return { entry, score: [...wanted].filter((w) => own.has(w)).length };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, opts.limit ?? 10)
        .map(({ entry: [path, n], score }) => ({ path, heading: "", startLine: 1, endLine: 1, text: n.text, score, via: ["keyword" as const] }));
    },
    async relevant(question, opts = {}) {
      const hits = await fake.engine.search(question, { ...opts, limit: 5000 });
      return [...new Set(hits.map((h) => h.path))].map((path) => ({ path, likely: !fake.maybe.has(path) }));
    },
    findExact: async () => ({ matches: 0, notes: 0, hits: [] }),
    async listNotes(q = {}) {
      const all = matching(q).map(meta).filter((n) => !fake.broken.has(n.path));
      all.sort((a, b) => a.path.localeCompare(b.path));
      return { total: all.length, notes: all.slice(q.offset ?? 0, (q.offset ?? 0) + Math.min(q.limit ?? 100, 100)) };
    },
    async readNote(path, opts = {}) {
      if (fake.gone) throw new Error(GONE);
      if (isLeftOut(path, fake.leftOut)) throw new Error(`"${path}" is in a folder that is left out of askvault.`);
      if (fake.broken.has(path)) throw new Error("The file couldn't be opened.");
      const note = notes.get(path);
      if (!note) throw Object.assign(new Error("No such note"), { name: "NotFoundError" });
      const page = opts.page ?? 1;
      if (page === 1) fake.reads.push(path);
      const lines = note.text.split(/(?<=\n)/);
      const pages = Math.max(1, Math.ceil(lines.length / fake.pageLines));
      return {
        path, page, pages, modifiedAt: "2026-01-01T00:00:00.000Z",
        content: lines.slice((page - 1) * fake.pageLines, page * fake.pageLines).join(""),
      };
    },
    related: async () => [],
    facets: async () => ({ folders: [], tags: [] }),
    estimateEmbedding: async () => ({ sections: 0, tokens: 0, ready: true }),
    close: async () => {},
    recall: async (places) => places.map((p) => (notes.has(p.path) && !isLeftOut(p.path, fake.leftOut) ? recalled(notes.get(p.path)!.text, p) : null)),
  };
  return fake;
}

export const reply = (text: string, over: Partial<AskReply> = {}): AskReply => ({
  text, input: 100, output: 20, cost: 0, truncated: false, ...over,
});
export const findings = (...list: { claim: string; quote: string }[]) => JSON.stringify({ findings: list });

/** The text of the note inside a prompt. */
export const noteIn = (req: AskRequest) => /<(note-\w+)>\n([\s\S]*)\n<\/\1>/.exec(req.prompt)?.[2] ?? "";
export const pathIn = (req: AskRequest) => /^Note: "(.*)"/m.exec(req.prompt)?.[1] ?? "";

/** Quotes each line of the note that starts with "Decision:", as a careful model would. */
export const careful = (req: AskRequest): AskReply => {
  if (req.task === "read") {
    const lines = noteIn(req).split("\n").filter((l) => l.startsWith("Decision:"));
    return reply(findings(...lines.map((l) => ({ claim: `It was decided: ${l.slice(10)}`, quote: l }))));
  }
  const numbers = [...req.prompt.matchAll(/^\[(\d+)\]/gm)].map((m) => Number(m[1]));
  return reply(`## Decisions\n\n${numbers.map((n) => `- Point ${n} [${n}]`).join("\n")}`);
};

export function scriptedModel(answer: (req: AskRequest, nth: number) => AskReply | Promise<AskReply> = careful) {
  const requests: AskRequest[] = [];
  let busy = 0;
  const seen = { most: 0 };
  const ask: Ask = async (req) => {
    const nth = requests.push(req);
    seen.most = Math.max(seen.most, ++busy);
    try {
      await new Promise((r) => setTimeout(r, 1));
      return await answer(req, nth);
    } finally {
      busy--;
    }
  };
  return { ask, requests, seen, of: (task: AskRequest["task"]) => requests.filter((r) => r.task === task) };
}

export const httpError = (status: number, message: string, headers: Record<string, string> = {}) =>
  Object.assign(new Error(message), { statusCode: status, responseBody: JSON.stringify({ error: { message, code: status } }), responseHeaders: headers });

/** An answer that was given up on, or whose connection broke, after this much of it. */
export const gaveUp = (text = "") => unfinished(text, new DOMException("Nothing arrived for too long.", "TimeoutError"));
export const brokeOff = (text = "") => unfinished(text, new TypeError("network error"));
const unfinished = (text: string, cause: Error) => new Unfinished({ text, input: 0, output: tokensOf(text), cost: null, truncated: false }, cause);

/** Bills a reply at the price on the list, for the text that was really sent. */
export const atListPrice = (req: AskRequest, answer: AskReply): AskReply => {
  const input = tokensOf(req.system + req.prompt);
  const output = Math.min(req.maxTokens, tokensOf(answer.text));
  return { ...answer, input, output, cost: priceOf(req.model, input, output) };
};

type MadeUpModel = { id: string; prompt?: string; completion?: string; context?: number; storing?: string; fixedForm?: boolean };

/** Loads the real catalogue code with made-up models. */
export async function loadModels(...models: MadeUpModel[]) {
  resetCatalogForTests();
  const bodies = stubOpenRouter(
    models.map((m) =>
      freeModel(m.id, m.id, {
        context_length: m.context ?? 128_000,
        pricing: { prompt: m.prompt ?? "0", completion: m.completion ?? "0", ...(m.storing ? { input_cache_write: m.storing } : {}) },
        supported_parameters: ["tools", ...(m.fixedForm ? ["response_format", "structured_outputs"] : ["response_format"])],
      }),
    ),
    () => Response.json({}),
  );
  await refreshCatalog(true);
  return bodies;
}

/** Chrome's lock manager, shared by "tabs". Closing a tab releases what it held. */
export function chromeLocks() {
  const held = new Map<string, () => void>();
  const manager = {
    async request(name: string, a: any, b?: any): Promise<any> {
      const options = b ? a : {};
      const work = b ?? a;
      if (held.has(name)) {
        if (options.ifAvailable) return work(null);
        await new Promise<void>((r) => setTimeout(r, 1));
        return manager.request(name, a, b);
      }
      let closed!: () => void;
      const closing = new Promise<void>((r) => (closed = r));
      held.set(name, () => {
        held.delete(name);
        closed();
      });
      try {
        return await Promise.race([work({ name }), closing]);
      } finally {
        held.delete(name);
      }
    },
    query: async () => ({ held: [...held.keys()].map((name) => ({ name })), pending: [] }),
  };
  vi.stubGlobal("navigator", { locks: manager, onLine: true });
  return { held, closeTab: () => [...held.values()].forEach((release) => release()) };
}

/** Two minutes later on the server's clock. By then a tab that was closed has said nothing for so long that its reading counts as stopped. */
export async function later() {
  const server = serverInUse();
  const { clock } = server;
  server.clock = () => clock() + 120_000;
  await desk().refresh();
}

// ---- running a whole analysis -----------------------------------------------

export const everything: Scope = { kind: "filters", filters: {} };
export const decisions = (n: number) =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [`Log/${String(i).padStart(3, "0")}.md`, `# Day ${i}\n\nDecision: we picked option ${i} today\n`]));

/** How long each wait was, instead of waiting. */
export const waits: number[] = [];

/** An empty database with these models on the list. */
export async function freshStart(...models: MadeUpModel[]) {
  await startDesk();
  waits.length = 0;
  await loadModels(...models);
  return chromeLocks();
}

export function open(
  fake: ReturnType<typeof notesEngine>,
  ask: Ask,
  over: { model?: () => string; vaultId?: string; vaultLabel?: string } = {},
) {
  return createAnalysis(
    {
      engine: fake.engine, vaultId: over.vaultId ?? "v1", vaultLabel: over.vaultLabel ?? "Garden",
      getModel: over.model ?? (() => "a/free:free"), allowTraining: () => false,
      getLeftOut: () => fake.leftOut,
    },
    { ask, wait: async (ms) => void waits.push(ms) },
  );
}

export async function when(analysis: Analysis, id: string, check: (r: Report) => boolean): Promise<Report> {
  for (let i = 0; i < 2000; i++) {
    const r = await analysis.get(id);
    if (r && check(r)) return r;
    await new Promise((done) => setTimeout(done, 2));
  }
  throw new Error(`Timed out. The report is ${JSON.stringify(await analysis.get(id)).slice(0, 600)}`);
}

/** A run lets go of its report once everything is saved. Before that, a late save could land in the next test's database. */
export async function settled(analysis: Analysis, id: string): Promise<Report> {
  await vi.waitFor(
    async () => {
      expect((await analysis.get(id))?.state).not.toBe("running");
      expect(await isLocked(id)).toBe(false);
    },
    { timeout: 8000, interval: 2 },
  );
  return (await getReport(id))!;
}

export async function run(analysis: Analysis, scope: Scope = everything, question = "What was decided?") {
  return settled(analysis, await analysis.start(await analysis.plan(question, scope)));
}

/** Says yes to whatever a step takes. */
export const go = async (analysis: Analysis, id: string, step: NextStep) => analysis.proceed(id, await analysis.preview(id, step));

export const readCount = (r: Report) => r.notes.filter((n) => n.status === "read").length;
