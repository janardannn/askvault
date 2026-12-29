/**
 * The engine itself: one vault, one database in memory. It runs inside the
 * worker, but knows nothing about workers, so tests can run it directly.
 */

import { asHandle, isChosen, type FolderSource } from "../folder";
import { isLeftOut, isMarkdown, openNote } from "../vault-browser";
import { embedBatch, embedMissing, type EmbedConfig } from "./embed";
import { CHOOSE_AGAIN, EngineError, LOST_ACCESS, notLoaded, notSaved, readingTrouble, trouble, type Trouble } from "./errors";
import { removeNotes, syncIndex } from "./indexer";
import { readHeading } from "./parse";
import { Prepared } from "./prepared";
import type { EngineConfig, ExactResult, Facets, Filters, IndexStatus, ListQuery, NoteList, NotePage, NotePlace, RelatedNote, RelevantNote, SectionHit } from "./protocol";
import { recalled } from "./recall";
import { inOrder, RERANKED, Reranker, rerankTexts } from "./rerank";
import { count, getMeta, prepareDb, rows, type Db } from "./schema";
import { findRelevant } from "./relevant";
import { facets, findExact, keywordSearch, listNotes, mergeHits, relatedNotes, resolveNote, similarByWords, toPages } from "./search";
import type { Shelf } from "./shelf";
import { NO_TABS, type Tabs } from "./tabs";
import { countEmbedded, countSections, estimateMissing, markPrepared, usedHashes, type VectorTable } from "./vectors";

export interface CoreOptions {
  db: Db;
  root: FileSystemDirectoryHandle;
  /** Where embeddings are kept. Without one they are gone when the engine closes. */
  shelf?: Shelf;
  tabs?: Tabs;
  onStatus?: (s: IndexStatus) => void;
  wait?: (ms: number) => Promise<void>;
}

const NO_SHELF: Shelf = { async *load() {}, async save() {}, async tidy() {} };
const QUERY_TIMEOUT = 8000;
const QUERIES_KEPT = 50;
/** So that switching between two models costs nothing. */
const MODELS_KEPT = 2;
const CLOSING_TIME = 5000;

export class EngineCore {
  private db: Db;
  private root: FileSystemDirectoryHandle;
  private config: EngineConfig = { excluded: [], embedding: null };
  private running: Promise<IndexStatus> | null = null;
  private queued: Promise<IndexStatus> | null = null;
  private shelf: Shelf;
  private tabs: Tabs;
  private embedding: { stop: AbortController; done: Promise<void> } | null = null;
  /** There may be more to embed than the run that is under way knows of. */
  private again = false;
  /** By model, the last one used at the end. */
  private prepared = new Map<string, Prepared>();
  /** Models someone asked an estimate for, once it is known what is saved for them. */
  private looked = new Map<string, Promise<void>>();
  private tidied = new Set<string>();
  private queries = new Map<string, number[]>();
  private reranker: Reranker | null = null;
  private counts: Pick<IndexStatus, "notes" | "sections" | "embedded" | "updatedAt"> | null = null;
  private progress: { done: number; total: number } | null = null;
  private failed: string[] = [];
  /** Notes of a chosen folder that turned out to have changed when someone wanted to read them. */
  private changed = new Set<string>();
  /** What the notes of a chosen folder said, once it was read. See `isChosen`. */
  private texts: Map<string, string> | null = null;
  private indexTrouble: Trouble | null = null;
  private embedTrouble: Trouble | null = null;
  /** The folders that were left out when every note was last read, or null before that. */
  private readWithout: string | null = null;
  private closed = false;

  constructor(private opts: CoreOptions) {
    this.db = opts.db;
    this.root = opts.root;
    this.shelf = opts.shelf ?? NO_SHELF;
    this.tabs = opts.tabs ?? NO_TABS;
    prepareDb(this.db);
    this.tabs.listen((model, vectors) => {
      if (this.closed || !this.prepared.has(model)) return;
      this.prepared.get(model)!.table.add(vectors);
      this.counts = null;
      this.report();
    });
  }

  async setFolder(source: FolderSource): Promise<IndexStatus> {
    this.root = asHandle(source);
    this.changed.clear();
    this.texts = null;
    return this.sync();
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
    this.counts = null;
    if (this.config.embedding) this.preparedWith(this.config.embedding.model);
    this.startEmbedding();
  }

  private indexFailed(err: unknown) {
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
    const { root } = this;
    try {
      this.failed = await syncIndex({
        db: this.db,
        root,
        excluded: () => this.config.excluded,
        rebuild,
        ...(this.texts && !rebuild && { texts: this.texts }),
        check: () => this.mustBeOpen(),
        onProgress: (done, total) => {
          if (rebuild) this.readWithout = null;
          this.progress = { done, total };
          this.indexChanged();
          this.report();
        },
      });
      if (isChosen(root) && root === this.root) this.texts ??= new Map();
      this.indexTrouble = null;
      this.readWithout = without;
      this.indexChanged();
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

  /** The vectors of a model that is in use. Those of the models before the last two go. */
  private preparedWith(model: string): Prepared {
    let found = this.prepared.get(model);
    this.prepared.delete(model);
    found ??= new Prepared(this.db, model, this.shelf, {
      loaded: () => {
        this.mustBeOpen();
        this.counts = null;
        this.report();
      },
      // what stopped for this can go on
      recovered: () => this.embedTrouble && this.startEmbedding(),
    });
    this.prepared.set(model, found);
    this.looked.delete(model);
    for (const old of [...this.prepared.keys()].slice(0, -MODELS_KEPT)) {
      const last = this.prepared.get(old)!;
      this.prepared.delete(old);
      last.drop();
    }
    return found;
  }

  /** Loads what is saved, then makes what is missing. */
  private startEmbedding() {
    const cfg = this.config.embedding;
    if (!cfg || this.closed) return;
    if (this.embedding) return void (this.again = true);
    this.embedTrouble = null;
    this.again = false;
    const prepared = this.preparedWith(cfg.model);
    if (prepared.isLoaded && !this.isMissing(cfg.model)) return this.tidy(prepared);
    const stop = new AbortController();
    const done = this.embed(cfg, prepared, stop.signal)
      .catch((err) => {
        if (!stop.signal.aborted) this.embedTrouble = trouble(err);
      })
      .finally(() => {
        this.embedding = null;
        if (this.closed) return;
        if (this.again && !this.embedTrouble && !stop.signal.aborted) this.startEmbedding();
        this.report();
      });
    this.embedding = { stop, done };
  }

  private isMissing(model: string): boolean {
    return estimateMissing(this.db, model).sections > 0;
  }

  private async embed(cfg: EmbedConfig, prepared: Prepared, signal: AbortSignal): Promise<void> {
    // paying for what is already there is worse than waiting
    const load = (again?: boolean) =>
      orStopped(prepared.load(again), signal).catch((err) => {
        signal.throwIfAborted();
        throw notLoaded(err);
      });
    await load();
    if (this.readWithout === null) return; // the first sync starts this again
    if (this.isMissing(cfg.model))
      await this.tabs.alone(cfg.model, signal, async (waited) => {
        if (waited && this.isMissing(cfg.model)) await load(true);
        await embedMissing(this.db, cfg, {
          signal,
          wait: this.opts.wait,
          check: () => {
            if (prepared.saver.isStuck) throw notSaved(prepared.saver.problem);
          },
          onMade: (made) => {
            prepared.add(made);
            this.tabs.tell(cfg.model, made);
            if (this.counts) this.counts.embedded += countSections(this.db, made.map(([hash]) => hash));
            this.report();
          },
        });
        // the next tab looks there first
        await orStopped(prepared.saver.flush(), signal);
      });
    this.tidy(prepared);
  }

  /** Once per visit, in the background, and only when it is certain what is still used. */
  private tidy({ model }: Prepared) {
    if (this.tidied.has(model) || this.readWithout === null || this.failed.length || this.indexTrouble) return;
    const used = usedHashes(this.db);
    if (!used.size) return;
    this.tidied.add(model);
    void this.shelf.tidy(model, used).catch(() => {}); // the next visit tries again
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
    return (model && this.prepared.get(model)?.table) || null;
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
    if (!reranker || reranker.isResting) return find(limit);
    const before = reranker.problem;
    const most = Math.max(limit, RERANKED);
    const places = await reranker.places(text, rerankTexts(this.db, find(most).slice(0, RERANKED)));
    const hits = find(most);
    if (this.reranker === reranker) {
      if (reranker.problem !== before) this.report();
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
  /** Throws when it can't be told what is saved already, since the numbers would be far too high. */
  async estimateEmbedding(model: string): Promise<{ sections: number; tokens: number; ready: boolean }> {
    const ready = this.hasReadAll();
    await (this.prepared.get(model)?.load() ?? this.look(model)).catch((err) => {
      throw notLoaded(err);
    });
    this.mustBeOpen();
    return { ...estimateMissing(this.db, model), ready: ready && this.hasReadAll() };
  }

  private hasReadAll(): boolean {
    return this.readWithout === JSON.stringify(this.config.excluded);
  }

  /** Finds out which sections already have a vector of a model that isn't in use, without keeping the vectors. */
  private look(model: string): Promise<void> {
    const known = this.looked.get(model);
    if (known) return known;
    const looking = (async () => {
      for await (const vectors of this.shelf.load(model)) {
        this.mustBeOpen();
        // the model was chosen meanwhile, and now knows better
        if (this.prepared.has(model)) return this.prepared.get(model)!.load();
        markPrepared(this.db, model, vectors.map(([hash]) => hash));
      }
    })();
    this.looked.set(model, looking);
    looking.catch(() => this.looked.delete(model));
    return looking;
  }

  async readNote(path: string, opts: { heading?: string; page?: number } = {}): Promise<NotePage> {
    const real = this.checkPath(path);
    const note = await this.liveText(real);
    let { text } = note;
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
    const { modified, outdated } = note;
    return { path: real, content: pages[page - 1], page, pages: pages.length, modifiedAt: new Date(modified).toISOString(), ...(outdated && { outdated }) };
  }

  /** The file as it is now. When a chosen folder can't give that anymore, the text it had at the time. */
  private async liveText(path: string): Promise<{ text: string; modified: number; outdated?: string }> {
    const root = this.root;
    let file: File | null = null;
    try {
      file = await openNote(root, path);
      return { text: await file.text(), modified: file.lastModified };
    } catch (err) {
      if (file && isChosen(root)) return this.textFromIndex(path);
      const name = (err as Error)?.name;
      if (name === "NotAllowedError") throw new EngineError(LOST_ACCESS, "folder");
      if (name === "NotFoundError" || name === "TypeMismatchError")
        throw new EngineError(`There is no note at "${path}". It may have been moved or deleted.`);
      throw new EngineError(`Couldn't read "${path}" (${(err as Error)?.message}).`);
    }
  }

  private textFromIndex(path: string): { text: string; modified: number; outdated: string } {
    this.mustBeOpen();
    if (!this.changed.has(path)) {
      this.changed.add(path);
      this.report();
    }
    const [found] = rows<[string, number]>(this.db, "select text, modified from note where path = ?", [path]);
    if (!found || isLeftOut(path, this.config.excluded)) throw new EngineError(`"${path}" has changed since the folder was chosen, so it can't be read. ${CHOOSE_AGAIN}`);
    const [text, modified] = found;
    const when = new Date(modified).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short" });
    return { text, modified, outdated: `This note has changed since the folder was chosen. This is its text from ${when}. ${CHOOSE_AGAIN}` };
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
    for (const { table } of this.prepared.values()) table.sectionsChanged();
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
    // a note that a list of files can't give anymore has changed since the list was made
    const changed = isChosen(this.root) ? [...new Set([...this.failed, ...this.changed])].sort() : [];
    const base = { ...this.current(), failed: this.failed, ...(changed.length && { changed }), ...(rerankProblem && { rerankProblem }) };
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

  /** Stops everything at once, and then saves what was paid for. The caller owns the database. */
  async close(): Promise<void> {
    this.closed = true;
    this.embedding?.stop.abort();
    this.reranker?.stop();
    this.tabs.close();
    await Promise.all([...this.prepared.values()].map(({ saver }) => saver.close(CLOSING_TIME)));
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

/** Waits for `work`, but not after the signal: what is no longer wanted must not hold up what is. */
function orStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    work.then(resolve, reject);
  });
}
