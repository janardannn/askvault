/**
 * The engine itself: one vault, one database. It runs inside the worker, but
 * knows nothing about workers or tabs, so tests can run it directly.
 */

import { isLeftOut, isMarkdown, openNote } from "../vault-browser";
import { embedBatch, embedMissing } from "./embed";
import { EngineError, LOST_ACCESS, readingTrouble, trouble, type Trouble } from "./errors";
import { removeNotes, syncIndex } from "./indexer";
import { readHeading } from "./parse";
import type { EngineConfig, ExactResult, Facets, Filters, IndexStatus, ListQuery, NoteList, NotePage, NotePlace, RelatedNote, RelevantNote, SectionHit } from "./protocol";
import { inOrder, RERANKED, Reranker, rerankTexts } from "./rerank";
import { count, getMeta, isDamaged, prepareDb, rows, type Db } from "./schema";
import { recalled } from "./recall";
import { findRelevant } from "./relevant";
import { facets, findExact, keywordSearch, listNotes, mergeHits, relatedNotes, resolveNote, similarByWords, toPages } from "./search";
import { countEmbedded, countSections, dropUnused, estimateMissing, keepModels, lastModel, VectorTable } from "./vectors";

export interface CoreOptions {
  db: Db;
  root: FileSystemDirectoryHandle;
  onStatus?: (s: IndexStatus) => void;
  wait?: (ms: number) => Promise<void>;
}

const QUERY_TIMEOUT = 8000;
const QUERIES_KEPT = 50;

export class EngineCore {
  private db: Db;
  private root: FileSystemDirectoryHandle;
  private config: EngineConfig = { excluded: [], embedding: null };
  private running: Promise<IndexStatus> | null = null;
  private queued: Promise<IndexStatus> | null = null;
  private embedding: { stop: AbortController; done: Promise<void> } | null = null;
  private table: VectorTable | null = null;
  private queries = new Map<string, number[]>();
  private reranker: Reranker | null = null;
  private counts: Pick<IndexStatus, "notes" | "sections" | "embedded" | "updatedAt"> | null = null;
  private progress: { done: number; total: number } | null = null;
  private failed: string[] = [];
  private indexTrouble: Trouble | null = null;
  private embedTrouble: Trouble | null = null;
  /** The folders that were left out when every note was last read, or null before that. */
  private readWithout: string | null = null;
  /** The database file is broken; only a new one will help. */
  damaged = false;
  private closed = false;

  constructor(private opts: CoreOptions) {
    this.db = opts.db;
    this.root = opts.root;
    prepareDb(this.db);
  }

  async configure(next: EngineConfig): Promise<void> {
    const before = this.config;
    this.config = structuredClone(next);
    if (JSON.stringify(before.rerank ?? null) !== JSON.stringify(next.rerank ?? null)) {
      this.reranker?.stop();
      this.reranker = this.config.rerank ? new Reranker(this.config.rerank) : null;
    }
    try {
      // out of the index at once, not at the next sync
      const leftOut = rows<[number, string]>(this.db, "select id, path from note").filter(([, p]) => isLeftOut(p, next.excluded));
      if (leftOut.length) {
        this.db.transaction(() => removeNotes(this.db, leftOut.map(([id]) => id)));
        this.indexChanged();
      }
      if (JSON.stringify(before.embedding) !== JSON.stringify(next.embedding)) await this.embeddingChanged();
    } catch (err) {
      this.mustBeOpen();
      this.indexFailed(err);
      // what was just left out may still be in the index
      this.embedding?.stop.abort();
      throw err;
    } finally {
      this.report();
    }
  }

  private async embeddingChanged() {
    await this.stopEmbedding();
    this.embedTrouble = null;
    const model = this.config.embedding?.model;
    if (model && this.table?.model !== model) {
      const previous = this.table?.model ?? lastModel(this.db);
      if (previous) keepModels(this.db, [model, previous]);
      this.table = null;
    }
    this.counts = null;
    if (this.readWithout !== null) this.startEmbedding();
  }

  private indexFailed(err: unknown) {
    this.damaged = isDamaged(err);
    this.indexTrouble = readingTrouble(err);
  }

  // ---- keeping the index current --------------------------------------------

  sync(): Promise<IndexStatus> {
    return this.enqueue(false);
  }
  rebuild(): Promise<IndexStatus> {
    // a rebuild is never merged into someone else's sync
    return this.running ? this.running.then(() => this.rebuild()) : this.enqueue(true);
  }

  /** One at a time. Calls during a run share one that starts when it ends, so they see every change. */
  private enqueue(rebuild: boolean): Promise<IndexStatus> {
    if (this.running)
      return (this.queued ??= this.running.then(() => {
        this.queued = null;
        return this.sync();
      }));
    return (this.running = this.update(rebuild).finally(() => (this.running = null)));
  }

  private async update(rebuild: boolean): Promise<IndexStatus> {
    // checking for changes is quick and happens often, so only a first index or a rebuild shows it
    if (rebuild || !this.current().notes) {
      this.progress = { done: 0, total: 0 };
      this.report();
    }
    const without = JSON.stringify(this.config.excluded);
    try {
      this.failed = await syncIndex({
        db: this.db,
        root: this.root,
        excluded: () => this.config.excluded,
        rebuild,
        check: () => this.mustBeOpen(),
        onProgress: (done, total) => {
          if (rebuild) this.readWithout = null;
          this.progress = { done, total };
          this.indexChanged();
          this.report();
        },
      });
      this.indexTrouble = null;
      this.readWithout = without;
      this.indexChanged();
      const model = this.config.embedding?.model;
      if (model && dropUnused(this.db, model)) this.table = null;
      this.startEmbedding();
    } catch (err) {
      this.mustBeOpen();
      this.indexFailed(err);
    } finally {
      this.progress = null;
    }
    this.report();
    return this.statusNow();
  }

  // ---- search by meaning ----------------------------------------------------

  private startEmbedding() {
    const cfg = this.config.embedding;
    if (!cfg || this.embedding) return;
    if (!estimateMissing(this.db, cfg.model).sections) {
      this.embedTrouble = null;
      return;
    }
    const stop = new AbortController();
    this.embedTrouble = null;
    const done = embedMissing(this.db, cfg, {
      signal: stop.signal,
      wait: this.opts.wait,
      onSaved: (saved) => {
        if (this.table?.model === cfg.model) this.table.add(saved);
        if (this.counts) this.counts.embedded += countSections(this.db, saved.map(([hash]) => hash));
        this.report();
      },
    })
      .catch((err) => {
        if (!stop.signal.aborted) this.embedTrouble = trouble(err);
      })
      .finally(() => {
        this.embedding = null;
        if (!this.closed) this.report();
      });
    this.embedding = { stop, done };
  }

  private async stopEmbedding() {
    this.embedding?.stop.abort();
    await this.embedding?.done;
  }

  /** Resolves when nothing is running in the background. */
  async settled(): Promise<void> {
    while (this.running || this.embedding) await (this.running ?? this.embedding!.done);
  }

  private vectors(): VectorTable | null {
    const model = this.config.embedding?.model;
    if (!model) return null;
    if (this.table?.model !== model) this.table = new VectorTable(this.db, model);
    return this.table;
  }

  private async embedQuery(text: string): Promise<number[] | null> {
    const cfg = this.config.embedding;
    if (!cfg || !this.vectors()?.size) return null;
    const key = `${cfg.model}\n${text}`;
    const known = this.queries.get(key);
    if (known) return known;
    try {
      const [vector] = await embedBatch(cfg, () => [text], { tries: 1, timeout: QUERY_TIMEOUT });
      if (this.queries.size >= QUERIES_KEPT) this.queries.delete(this.queries.keys().next().value!);
      this.queries.set(key, vector);
      return this.config.embedding?.model === cfg.model ? vector : null;
    } catch {
      return null; // keyword results are better than none
    }
  }

  // ---- questions ------------------------------------------------------------

  async search(
    query: string,
    opts: { filters?: Filters; limit?: number; mode?: "auto" | "keyword"; rerank?: boolean } = {},
  ): Promise<SectionHit[]> {
    const text = query.trim();
    if (!text) return [];
    const limit = Math.max(1, Math.floor(opts.limit ?? 10));
    const model = this.config.embedding?.model;
    const vector = opts.mode === "keyword" ? null : await this.embedQuery(text);
    // looked up again after every wait, since settings and notes may have changed meanwhile
    const find = (most: number) => {
      this.mustBeOpen();
      const candidates = Math.max(200, most * 5);
      const keyword = keywordSearch(this.db, text, opts.filters, candidates);
      const sameModel = this.config.embedding?.model === model;
      const meaning = vector && sameModel ? (this.vectors()?.search(vector, opts.filters, candidates) ?? []) : [];
      // a folder that was just left out can still be in an index that couldn't be changed
      return mergeHits(this.db, keyword, meaning, most).filter((h) => !isLeftOut(h.path, this.config.excluded));
    };

    const reranker = opts.rerank ? this.reranker : null;
    if (!reranker || reranker.problem) return find(limit);
    const most = Math.max(limit, RERANKED);
    const places = await reranker.places(text, rerankTexts(this.db, find(most).slice(0, RERANKED)));
    const hits = find(most);
    if (this.reranker === reranker) {
      if (reranker.problem) this.report();
      if (places) return inOrder(hits, rerankTexts(this.db, hits), places).slice(0, limit);
    }
    return hits.slice(0, limit);
  }

  async relevant(question: string, opts: { filters?: Filters; mode?: "auto" | "keyword" } = {}): Promise<RelevantNote[]> {
    const text = question.trim();
    if (!text) return [];
    const model = this.config.embedding?.model;
    const vector = opts.mode === "keyword" ? null : await this.embedQuery(text);
    this.mustBeOpen();
    const close = vector && this.config.embedding?.model === model ? (this.vectors()?.closeness(vector, opts.filters) ?? null) : null;
    return findRelevant(this.db, text, opts.filters, close).filter((n) => !isLeftOut(n.path, this.config.excluded));
  }

  async findExact(text: string, filters?: Filters): Promise<ExactResult> {
    return findExact(this.db, text, filters);
  }
  async listNotes(query?: ListQuery): Promise<NoteList> {
    return listNotes(this.db, query);
  }
  async facets(): Promise<Facets> {
    return facets(this.db);
  }
  async related(path: string, limit = 10): Promise<RelatedNote[]> {
    return relatedNotes(this.db, path, limit, (note, n) =>
      this.vectors()?.size ? this.vectors()!.similarNotes(note, n) : similarByWords(this.db, note, n),
    );
  }
  async estimateEmbedding(model: string): Promise<{ sections: number; tokens: number; ready: boolean }> {
    return { ...estimateMissing(this.db, model), ready: this.readWithout === JSON.stringify(this.config.excluded) };
  }

  async readNote(path: string, opts: { heading?: string; page?: number } = {}): Promise<NotePage> {
    const real = this.checkPath(path);
    let file: File;
    let text: string;
    try {
      file = await openNote(this.root, real);
      text = await file.text();
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === "NotAllowedError") throw new EngineError(LOST_ACCESS, "folder");
      if (name === "NotFoundError" || name === "TypeMismatchError")
        throw new EngineError(`There is no note at "${real}". It may have been moved or deleted.`);
      throw new EngineError(`Couldn't read "${real}" (${(err as Error)?.message}).`);
    }
    if (opts.heading?.trim()) {
      const found = readHeading(text, opts.heading);
      if ("headings" in found) {
        const list = found.headings.slice(0, 40).join("; ");
        throw new EngineError(`"${real}" has no heading "${opts.heading}". ${list ? `Its headings are: ${list}` : "It has no headings."}`);
      }
      text = found.text;
    }
    const pages = toPages(text);
    const page = Math.min(pages.length, Math.max(1, Math.floor(opts.page ?? 1)));
    return { path: real, content: pages[page - 1], page, pages: pages.length, modifiedAt: new Date(file.lastModified).toISOString() };
  }

  /** The real path of a note we may read. Refuses everything else. */
  private checkPath(input: string): string {
    const path = input.trim().replace(/^\/+/, "");
    if (!path || path.split("/").some((p) => !p || p === "." || p === ".."))
      throw new EngineError(`"${input}" isn't a path inside your vault.`);
    if (isLeftOut(path, this.config.excluded)) throw new EngineError(`"${path}" is in a folder that is left out of askvault.`);
    // everything in the index is Markdown and allowed, so a near miss is safe to correct
    const known = resolveNote(this.db, path);
    if (known) return known.path;
    if (!isMarkdown(path)) throw new EngineError(`"${path}" isn't a Markdown note. askvault only reads .md files.`);
    return path;
  }

  // ---- status ---------------------------------------------------------------

  async status(): Promise<IndexStatus> {
    return this.statusNow();
  }

  private indexChanged() {
    this.counts = null;
    this.table?.sectionsChanged();
  }

  private current() {
    const model = this.config.embedding?.model;
    try {
      return (this.counts ??= {
        notes: count(this.db, "select count(*) from note"),
        sections: count(this.db, "select count(*) from section"),
        embedded: model ? countEmbedded(this.db, model) : 0,
        updatedAt: getMeta<number>(this.db, "updated"),
      });
    } catch (err) {
      // a status is how the user hears about a broken index, so it can't fail with it
      this.indexFailed(err);
      return { notes: 0, sections: 0, embedded: 0, updatedAt: null };
    }
  }

  private statusNow(): IndexStatus {
    const rerankProblem = this.reranker?.problem;
    const base = { ...this.current(), failed: this.failed, ...(rerankProblem && { rerankProblem }) };
    if (this.progress) return { state: "indexing", ...base, ...this.progress };
    const problem = this.indexTrouble ?? (this.embedding ? null : this.embedTrouble);
    if (problem) return { state: "error", ...base, ...problem };
    if (this.embedding) return { state: "embedding", ...base, done: base.embedded, total: base.sections };
    return { state: "idle", ...base };
  }

  private report() {
    if (!this.closed) this.opts.onStatus?.(this.statusNow());
  }

  private mustBeOpen() {
    if (this.closed) throw new EngineError("The search engine was closed.");
  }

  /** Stop everything. The caller owns the database and closes it afterwards. */
  close(): void {
    this.closed = true;
    this.embedding?.stop.abort();
    this.reranker?.stop();
  }

  /** From the files, since the index can be behind them. */
  async recall(places: NotePlace[]): Promise<(string | null)[]> {
    const notes = new Map<string, Promise<string | null>>();
    const read = async (path: string) => {
      try {
        // the index also knows notes by a part of their path, but that would be another place
        return this.checkPath(path) === path ? await (await openNote(this.root, path)).text() : null;
      } catch {
        return null;
      }
    };
    return Promise.all(
      places.map(async (place) => {
        const { path } = place;
        if (!notes.has(path)) notes.set(path, read(path));
        const text = await notes.get(path)!;
        // its folder can have been left out while it was read
        return text === null || isLeftOut(path, this.config.excluded) ? null : recalled(text, place);
      }),
    );
  }
}
