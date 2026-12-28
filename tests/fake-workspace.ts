/** An in-memory Workspace that behaves like the real one, for interface tests and for looking at the site. */

import type { Analysis, NextRun, NoteResult, Report, RunPlan, Scope } from "@/lib/analysis/types";
import type { Engine, EngineConfig, Filters, IndexStatus, NoteMeta, RelatedNote, SectionHit } from "@/lib/engine/protocol";
import type { Storage, StorageStatus } from "@/lib/storage/types";
import type { VaultFile, VaultFiles } from "@/lib/vault-files";
import type { Workspace } from "@/lib/workspace";
import { FAKE_NOTES, type FakeNote } from "./fake-notes";

interface Section {
  path: string;
  heading: string;
  startLine: number;
  endLine: number;
  text: string;
}

const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
const titleOf = (path: string) => path.split("/").pop()!.replace(/\.md$/, "");
const tagsOf = (n: FakeNote) => (n.text.match(/^tags: \[(.*)\]$/m)?.[1] ?? "").split(", ").filter(Boolean);
const tokensOf = (n: FakeNote) => Math.ceil(n.text.length / 4);

function emitter<T>() {
  const listeners = new Set<(v: T) => void>();
  return {
    emit: (v: T) => listeners.forEach((l) => l(v)),
    on: (cb: (v: T) => void) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  };
}

function sectionsOf(path: string, text: string): Section[] {
  const lines = text.split("\n");
  const out: Section[] = [];
  const trail: string[] = [];
  let start = 0;
  const push = (end: number) => {
    const body = lines.slice(start, end).join("\n").trim();
    if (body) out.push({ path, heading: trail.filter(Boolean).join(" > "), startLine: start + 1, endLine: end, text: body });
  };
  lines.forEach((line, i) => {
    const h = /^(#+) (.*)/.exec(line);
    if (!h) return;
    push(i);
    start = i;
    trail.length = h[1].length - 1;
    trail[h[1].length - 1] = h[2];
  });
  push(lines.length);
  return out;
}

export interface FakeOptions {
  /** Notes that share something with a question, but not enough. */
  maybe?: string[];
  notes?: Record<string, FakeNote>;
  vaultId?: string;
  /** Ids of this browser's other vaults. */
  otherVaults?: string[];
  blocked?: boolean;
  failed?: string[];
  /** Notes a plan reports as impossible to open. */
  unsure?: string[];
  /** Why a plan may be missing newer notes. */
  unchecked?: string;
  /** Notes taken out of a report because their folder was left out since. */
  leftOut?: number;
  /** Pictures and PDFs in the vault, by path. */
  files?: Record<string, BlobPart>;
  /** Embedding models this vault is already prepared with. */
  prepared?: string[];
  /** Pause between notes in a thorough run. */
  pace?: number;
  /** Charge three times the estimate, to reach the cost stop. */
  overspend?: boolean;
}

export function createFakeEngine(opts: FakeOptions = {}) {
  const notes = opts.notes ?? FAKE_NOTES;
  const calls: { name: string; args: unknown[] }[] = [];
  const log = (name: string, ...args: unknown[]) => void calls.push({ name, args });
  const status$ = emitter<IndexStatus>();
  let config: EngineConfig = { excluded: [], embedding: null };

  const visible = () =>
    Object.keys(notes).filter((p) => !config.excluded.some((x) => p.startsWith(`${x}/`)));
  const sections = () => visible().flatMap((p) => sectionsOf(p, notes[p].text));
  const matches = (path: string, f: Filters = {}): boolean => {
    const { date } = notes[path];
    return (
      (!f.folder || path.startsWith(`${f.folder}/`)) &&
      (f.tags ?? []).every((t) => tagsOf(notes[path]).includes(t)) &&
      (!f.after || date >= f.after) &&
      (!f.before || date <= f.before) &&
      (!f.paths || f.paths.includes(path)) &&
      (!f.oneOf || f.oneOf.some((x) => matches(path, x)))
    );
  };
  const meta = (path: string): NoteMeta => ({
    path, title: titleOf(path), date: notes[path].date, modifiedAt: `${notes[path].date}T09:30:00.000Z`,
    sizeKB: Math.round(notes[path].text.length / 102.4) / 10, tags: tagsOf(notes[path]),
  });

  let status: IndexStatus = { state: "idle", notes: 0, sections: 0, embedded: 0, failed: [], updatedAt: null };
  const set = (patch: Partial<IndexStatus>) => {
    status = { ...status, done: undefined, total: undefined, message: undefined, problem: undefined, ...patch };
    status$.emit(status);
    return status;
  };
  if (opts.blocked) status = { ...status, state: "blocked" };
  const settle = () => {
    const all = sections();
    return set({
      state: "idle", notes: visible().length, sections: all.length,
      embedded: config.embedding ? all.length : 0, failed: opts.failed ?? [], updatedAt: Date.now(),
    });
  };

  const engine: Engine = {
    async configure(next) {
      log("configure", next);
      config = next;
    },
    async sync() {
      log("sync");
      return status.state === "blocked" ? status : settle();
    },
    async rebuild() {
      log("rebuild");
      return settle();
    },
    status: async () => status,
    onStatus: status$.on,
    async takeOver() {
      log("takeOver");
      return settle();
    },
    async relevant(question, o = {}) {
      const hits = await engine.search(question, { ...o, limit: 60 });
      return [...new Set(hits.map((h) => h.path))].map((path) => ({ path, likely: !opts.maybe?.includes(path) }));
    },
    async search(query, o = {}) {
      log("search", query, o);
      const wanted = words(query);
      return sections()
        .filter((s) => matches(s.path, o.filters))
        .map((s): SectionHit => {
          const own = words(`${s.path} ${s.heading} ${s.text}`);
          const score = wanted.filter((w) => own.includes(w)).length;
          const via: SectionHit["via"] = config.embedding && score > 1 ? ["keyword", "meaning"] : ["keyword"];
          return { ...s, score, via };
        })
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, o.limit ?? 10);
    },
    async findExact(text, filters) {
      log("findExact", text, filters);
      const hits = visible().filter((p) => matches(p, filters)).flatMap((path) =>
        notes[path].text.split("\n").flatMap((line, i) =>
          line.toLowerCase().includes(text.toLowerCase()) ? [{ path, line: i + 1, text: line }] : [],
        ),
      );
      return { matches: hits.length, notes: new Set(hits.map((h) => h.path)).size, hits: hits.slice(0, 100) };
    },
    async listNotes(q = {}) {
      log("listNotes", q);
      const all = visible().filter((p) => matches(p, q)).map(meta);
      all.sort((a, b) =>
        q.sort === "path" ? a.path.localeCompare(b.path)
        : q.sort === "size" ? b.sizeKB - a.sizeKB
        : b.date.localeCompare(a.date) || a.path.localeCompare(b.path));
      const offset = q.offset ?? 0;
      return { total: all.length, notes: all.slice(offset, offset + Math.min(q.limit ?? 100, 100)) };
    },
    async readNote(path, o = {}) {
      log("readNote", path, o);
      if (!notes[path]) throw new Error(`There is no note at "${path}".`);
      return { path, content: notes[path].text, page: 1, pages: 1, modifiedAt: `${notes[path].date}T09:30:00.000Z` };
    },
    async related(path) {
      log("related", path);
      const links = (p: string) => [...notes[p].text.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]);
      const mine = tagsOf(notes[path]);
      return visible().filter((p) => p !== path).flatMap((p): RelatedNote[] =>
        links(path).includes(titleOf(p)) ? [{ path: p, title: titleOf(p), why: "links to" }]
        : links(p).includes(titleOf(path)) ? [{ path: p, title: titleOf(p), why: "linked from" }]
        : mine.length > 1 && mine.every((t) => tagsOf(notes[p]).includes(t)) ? [{ path: p, title: titleOf(p), why: "similar" }]
        : []).slice(0, 8);
    },
    async facets() {
      log("facets");
      const folders = new Map<string, number>();
      const tags = new Map<string, number>();
      for (const p of visible()) {
        const parts = p.split("/").slice(0, -1);
        parts.forEach((_, i) => {
          const f = parts.slice(0, i + 1).join("/");
          folders.set(f, (folders.get(f) ?? 0) + 1);
        });
        for (const t of tagsOf(notes[p])) tags.set(t, (tags.get(t) ?? 0) + 1);
      }
      return {
        folders: [...folders].map(([path, n]) => ({ path, notes: n })).sort((a, b) => a.path.localeCompare(b.path)),
        tags: [...tags].map(([tag, n]) => ({ tag, notes: n })).sort((a, b) => b.notes - a.notes),
      };
    },
    async estimateEmbedding(model) {
      log("estimateEmbedding", model);
      const ready = status.updatedAt !== null;
      if (!ready || opts.prepared?.includes(model)) return { sections: 0, tokens: 0, ready };
      return { sections: sections().length, tokens: visible().reduce((a, p) => a + tokensOf(notes[p]), 0), ready };
    },
    async close() {
      log("close");
    },
  };
  return { engine, calls, setStatus: set, named: (name: string) => calls.filter((c) => c.name === name), get config() { return config; } };
}

export function createFakeAnalysis(engine: Engine, opts: FakeOptions = {}) {
  const notes = opts.notes ?? FAKE_NOTES;
  const reports = new Map<string, Report>();
  const changed = emitter<Report>();
  const started: RunPlan[] = [];
  const proceeded: NextRun[] = [];
  const paused: string[] = []; // every report that was asked to stop
  let runs = 0;
  const PRICE = 0.4 / 1_000_000;

  const save = (r: Report) => {
    const next = { ...r, updatedAt: Math.max(Date.now(), r.updatedAt + 1) }; // each version is later than the one before, as in the real one
    reports.set(r.id, next);
    changed.emit(next);
    return next;
  };
  const readOne = (path: string): NoteResult => {
    if (opts.failed?.includes(path)) return { path, hash: "", status: "failed", error: "The file couldn't be opened.", findings: [] };
    const lines = notes[path].text.split("\n");
    const at = lines.findIndex((l, i) => i > 4 && l.length > 40 && !l.startsWith("#"));
    const findings = at < 0 ? [] : [{ path, claim: `${titleOf(path)} has something to say about this`, quote: lines[at].replace(/[*="]/g, "").slice(0, 120), line: at + 1 }];
    return { path, hash: "h", status: "read", findings };
  };
  const write = (r: Report) => {
    const findings = r.notes.flatMap((n) => n.findings);
    return [
      "## Short answer", "",
      `The notes agree on more than they disagree. Speed and simplicity come up again and again. ${findings[0] ? `(${findings[0].path}:${findings[0].line})` : ""}`, "",
      "## What the notes say", "",
      ...findings.slice(0, 8).map((f) => `- ${f.claim}: "${f.quote}" (${f.path}:${f.line})`), "",
      "## What changed over time", "",
      "| When | What |", "|---|---|", "| October | Chose to keep data on the device |", "| December | Moved the freeze by a week |",
    ].join("\n");
  };

  async function run(id: string) {
    for (;;) {
      await new Promise((r) => setTimeout(r, opts.pace ?? 0));
      const r = reports.get(id);
      if (!r || r.state !== "running") return;
      const i = r.notes.findIndex((n) => n.status === "waiting");
      if (i < 0) return void save({ ...r, state: "done", markdown: write(r), written: { first: r.written?.first ?? Date.now(), last: Date.now() }, droppedQuotes: 2 });
      const cost = r.cost + tokensOf(notes[r.notes[i].path]) * PRICE * (opts.overspend ? 3 : 1);
      const next = { ...r, cost, notes: r.notes.map((n, j) => (j === i ? readOne(n.path) : n)) };
      const over = !!opts.overspend && r.estimatedCost !== null && cost > r.estimatedCost * 1.25;
      save(over ? { ...next, state: "over-budget" } : next);
    }
  }
  const go = (id: string, patch: Partial<Report> = {}) => {
    save({ ...reports.get(id)!, state: "running", ...patch });
    void run(id);
  };

  const toRead = (r: Report, step: NextRun["step"]) =>
    r.notes.filter((n) => step === "rerun" || n.status === (step === "retry" ? "failed" : "waiting")).map((n) => n.path);

  const analysis: Analysis = {
    async plan(question, scope: Scope) {
      let paths: string[];
      let maybe: string[] = [];
      if (scope.kind === "notes") paths = scope.paths;
      else if (scope.kind === "relevant") {
        const found = await engine.relevant(question, { filters: scope.filters });
        paths = found.filter((n) => n.likely).map((n) => n.path);
        maybe = found.filter((n) => !n.likely).map((n) => n.path);
      } else paths = (await engine.listNotes({ ...scope.filters, sort: "date", limit: 100 })).notes.map((n) => n.path);
      const plannedOf = (path: string) => ({ path, title: titleOf(path), date: notes[path].date, tokens: tokensOf(notes[path]) });
      const planned = paths.map(plannedOf);
      const tokens = planned.reduce((a, n) => a + n.tokens, 0);
      return { question, scope, notes: planned, maybe: maybe.map(plannedOf), unsure: opts.unsure ?? [], unchecked: opts.unchecked, model: "maker/steady", tokens, estimatedCost: tokens * PRICE };
    },
    async start(plan) {
      started.push(plan);
      const id = `r${++runs}`;
      reports.set(id, {
        id, title: plan.question.slice(0, 60), question: plan.question, scope: plan.scope, model: plan.model, vaultId: opts.vaultId ?? "fake", vaultLabel: "Fjord notes",
        state: "running", notes: plan.notes.map((n) => ({ path: n.path, hash: "", status: "waiting", findings: [] })), unsure: plan.unsure, unchecked: plan.unchecked, leftOut: opts.leftOut, droppedQuotes: 0, markdown: "",
        estimatedCost: plan.estimatedCost, cost: 0, createdAt: Date.now(), updatedAt: Date.now(),
      });
      go(id);
      return id;
    },
    // the real one only calls off a report that isn't going yet, and leaves an ended one alone
    pause: async (id) => {
      paused.push(id);
      if (reports.get(id)?.state === "running") save({ ...reports.get(id)!, state: "paused" });
    },
    async preview(id, step) {
      const r = reports.get(id)!;
      const tokens = toRead(r, step).reduce((sum, path) => sum + tokensOf(notes[path]), 0);
      return {
        step, notes: toRead(r, step).length, model: r.model, modelChanged: false, tokens, estimatedCost: tokens * PRICE,
        needsYes: step === "rerun" || r.state === "over-budget",
      };
    },
    async proceed(id, agreed) {
      proceeded.push(agreed);
      const r = reports.get(id)!;
      const again = new Set(toRead(r, agreed.step));
      go(id, {
        model: agreed.model, estimatedCost: r.cost + (agreed.estimatedCost ?? 0),
        notes: r.notes.map((n) => (again.has(n.path) ? { ...n, status: "waiting" } : n)),
      });
    },
    list: async () => [...reports.values()].sort((a, b) => b.updatedAt - a.updatedAt),
    get: async (id) => reports.get(id) ?? null,
    isHere: async (r) => r.vaultId === (opts.vaultId ?? "fake") || r.vaultLabel === "Fjord notes",
    isOtherVault: async (id) => (opts.otherVaults ?? []).includes(id),
    rename: async (id, title) => void save({ ...reports.get(id)!, title }),
    remove: async (id) => void reports.delete(id),
    exportMarkdown: (r) => `# ${r.title}\n\n${r.markdown}`,
    subscribe: changed.on,
  };
  return { analysis, started, proceeded, paused, put: (r: Report) => (reports.set(r.id, r), changed.emit(r)) };
}

export function createFakeStorage() {
  const status$ = emitter<StorageStatus>();
  const incoming$ = emitter<void>();
  const calls: { name: string; args: unknown[] }[] = [];
  const log = (name: string, ...args: unknown[]) => void calls.push({ name, args });
  let status: StorageStatus = { folder: null, database: null };
  const set = (patch: Partial<StorageStatus>) => {
    status = { ...status, ...patch };
    status$.emit(status);
  };
  const storage: Storage = {
    status: () => status,
    subscribe: status$.on,
    async connectFolder(handle) {
      log("connectFolder", handle);
      set({ folder: { name: handle.name, state: "ready", lastSync: Date.now() } });
    },
    async reopenFolder() {
      log("reopenFolder");
      set({ folder: { ...status.folder!, state: "ready", lastSync: Date.now() } });
      return true;
    },
    async disconnectFolder() {
      log("disconnectFolder");
      set({ folder: null });
    },
    async testDatabase(cfg) {
      log("testDatabase", cfg);
      return cfg.token === "wrong" ? { ok: false, message: "The database refused this token." } : { ok: true, message: "Connected. The database is empty and ready." };
    },
    async connectDatabase(cfg, passphrase) {
      log("connectDatabase", cfg, passphrase);
      set({ database: { name: new URL(cfg.url.replace("libsql:", "https:")).host, state: "ready", lastSync: Date.now() } });
      return { openrouter: "sk-or-test", database: cfg };
    },
    async disconnectDatabase(passphrase, o) {
      log("disconnectDatabase", passphrase, o);
      set({ database: null });
      return { openrouter: "sk-or-test" };
    },
    passphraseChanged: async (p) => log("passphraseChanged", p),
    syncNow: async () => log("syncNow"),
    onIncoming: incoming$.on,
    close: () => log("close"),
  };
  return { storage, calls, setStatus: set, incoming: () => incoming$.emit(), named: (name: string) => calls.filter((c) => c.name === name) };
}

/** Pictures and PDFs by path. Their contents are whatever a test puts in. */
export function createFakeFiles(files: Record<string, BlobPart> = {}): VaultFiles {
  const all = (): VaultFile[] => Object.keys(files).sort().map((path) => ({ path, kind: /\.pdf$/i.test(path) ? "pdf" : "picture" }));
  return {
    list: async () => all(),
    find: async (target) => all().find((f) => f.path === target || f.path.endsWith(`/${target}`)) ?? null,
    open: async (path) => {
      if (!(path in files)) throw new Error(`There is no file at "${path}".`);
      return new File([files[path]], path.split("/").at(-1)!);
    },
    refresh: () => {},
  };
}

export function createFakeWorkspace(opts: FakeOptions = {}) {
  const engine = createFakeEngine(opts);
  const analysis = createFakeAnalysis(engine.engine, opts);
  const storage = createFakeStorage();
  const workspace: Workspace = { vaultId: opts.vaultId ?? "fake", engine: engine.engine, analysis: analysis.analysis, storage: storage.storage, files: createFakeFiles(opts.files) };
  return { workspace, engine, analysis, storage };
}
