/** Stored vectors, and the in-memory copy that is searched. */

import { filterNotes } from "./filters";
import { embedInput } from "./indexer";
import type { Filters } from "./protocol";
import { count, rows, type Db } from "./schema";

/** Below this many sections every match is worth showing. */
const FEW = 50;

const missing = "s.hash is not null and not exists(select 1 from vector v where v.model = ? and v.hash = s.hash)";

export function missingHashes(db: Db, model: string): string[] {
  return rows<[string]>(db, `select s.hash from section s where ${missing} group by s.hash order by min(s.id)`, [model]).map(([h]) => h);
}

/** Identical sections are sent once, so they are counted once. */
export function estimateMissing(db: Db, model: string): { sections: number; tokens: number } {
  const [[sections, tokens]] = rows<[number, number | null]>(
    db,
    `select count(*), sum(tokens) from (select max(s.tokens) tokens from section s where ${missing} group by s.hash)`,
    [model],
  );
  return { sections, tokens: tokens ?? 0 };
}

export function countEmbedded(db: Db, model: string): number {
  return count(db, `select count(*) from section s where not (${missing})`, [model]);
}

/** How many sections share these vectors. */
export function countSections(db: Db, hashes: string[]): number {
  return count(db, `select count(*) from section where hash in (${hashes.map(() => "?").join()})`, hashes);
}

export function textFor(db: Db, hash: string): string | null {
  const row = rows<[string, string, string, number, number]>(
    db,
    "select n.title, s.heading, n.text, s.from_char, s.to_char from section s join note n on n.id = s.note where s.hash = ? limit 1",
    [hash],
  )[0];
  return row ? embedInput(row[0], row[1], row[2].slice(row[3], row[4])) : null;
}

export function saveVectors(db: Db, model: string, vectors: [string, Int8Array][]): void {
  db.transaction(() => {
    const add = db.prepare("insert or replace into vector(model, hash, data) values(?, ?, ?)");
    try {
      for (const [hash, data] of vectors) add.bind([model, hash, new Uint8Array(data.buffer, data.byteOffset, data.length)]).stepReset();
    } finally {
      add.finalize();
    }
  });
}

/** The model that was used last, whose vectors are worth keeping when another is chosen. */
export function lastModel(db: Db): string {
  return rows<[string]>(db, "select model from vector order by rowid desc limit 1")[0]?.[0] ?? "";
}

/** Vectors of these models stay, so switching between two costs nothing. */
export function keepModels(db: Db, models: string[]): void {
  db.exec({ sql: `delete from vector where model not in (${models.map(() => "?").join()})`, bind: models });
}

/** Old versions of edited notes add up. Some are kept, because edits get undone and notes get moved. */
export function dropUnused(db: Db, model: string): boolean {
  const used = count(db, "select count(distinct hash) from section");
  if (!used || count(db, "select count(*) from vector where model = ?", [model]) < used * 2 + 1000) return false;
  db.exec({ sql: "delete from vector where model = ? and hash not in (select hash from section where hash is not null)", bind: [model] });
  return true;
}

function usual(scores: number[]): { mean: number; spread: number } {
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  return { mean, spread: Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / scores.length) };
}

/** Every vector of one model in one block of memory, searched by going through all of them. */
export class VectorTable {
  private rowOf = new Map<string, number>();
  private data = new Int8Array(0);
  private norms: number[] = [];
  private dims = 0;
  private sections: { id: number; note: number; row: number }[] | null = null;

  constructor(
    private db: Db,
    readonly model: string,
  ) {
    const all = db.prepare("select hash, data from vector where model = ?");
    try {
      all.bind([model]);
      while (all.step()) this.put(all.getString(0)!, new Int8Array(all.getBlob(1)!.buffer));
    } finally {
      all.finalize();
    }
  }

  get size() {
    return this.rowOf.size;
  }

  add(vectors: [string, Int8Array][]) {
    for (const [hash, v] of vectors) this.put(hash, v);
    this.sections = null;
  }

  /** Call after the index changes: sections may have come, gone or moved. */
  sectionsChanged() {
    this.sections = null;
  }

  private put(hash: string, v: Int8Array) {
    this.dims ||= v.length;
    if (v.length !== this.dims || this.rowOf.has(hash)) return;
    const row = this.norms.length;
    if ((row + 1) * this.dims > this.data.length) {
      const grown = new Int8Array(Math.max(256, Math.ceil((row + 1) * 1.5)) * this.dims);
      grown.set(this.data);
      this.data = grown;
    }
    this.data.set(v, row * this.dims);
    let sum = 0;
    for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
    this.norms.push(Math.sqrt(sum) || 1);
    this.rowOf.set(hash, row);
  }

  private located() {
    return (this.sections ??= rows<[number, number, string]>(this.db, "select id, note, hash from section where hash is not null").flatMap(
      ([id, note, hash]) => {
        const row = this.rowOf.get(hash);
        return row === undefined ? [] : [{ id, note, row }];
      },
    ));
  }

  /** Section ids, closest in meaning first. */
  search(query: ArrayLike<number>, filters: Filters | undefined, limit: number): number[] {
    return this.closest(query, this.within(filters))
      .slice(0, limit)
      .map(([s]) => s.id);
  }

  /**
   * How far each note's best section stands out from the rest of the vault. Null
   * when there are too few sections to say what is usual.
   */
  closeness(query: ArrayLike<number>, filters: Filters | undefined): { steps: Map<number, number>; best: number } | null {
    const all = this.located();
    if (query.length !== this.dims || all.length < FEW) return null;
    const { mean, spread } = usual(this.scores(query, all)); // of the whole vault, whatever the filters are
    if (!spread) return null;
    const sections = this.within(filters);
    const steps = new Map<number, number>();
    let best = 0;
    this.scores(query, sections).forEach((score, i) => {
      const step = (score - mean) / spread;
      best = Math.max(best, step);
      steps.set(sections[i].note, Math.max(step, steps.get(sections[i].note) ?? -Infinity));
    });
    return { steps, best };
  }

  private within(filters: Filters | undefined) {
    const where = filterNotes(this.db, filters);
    if (!where.sql) return this.located();
    const allowed = new Set(rows<[number]>(this.db, `select n.id from note n where ${where.sql}`, where.bind).map(([id]) => id));
    return this.located().filter((s) => allowed.has(s.note));
  }

  /** Notes closest in meaning to a whole note. */
  similarNotes(note: number, limit: number): number[] {
    const sections = this.located();
    const own = sections.filter((s) => s.note === note);
    if (!own.length) return [];
    const middle = new Float64Array(this.dims);
    for (const { row } of own)
      for (let i = 0; i < this.dims; i++) middle[i] += this.data[row * this.dims + i] / this.norms[row];
    const others = this.closest(middle, sections.filter((s) => s.note !== note));
    return [...new Set(others.map(([s]) => s.note))].slice(0, limit);
  }

  private scores(query: ArrayLike<number>, sections: { row: number }[]): number[] {
    const { data, dims, norms } = this;
    const q = Float32Array.from(query);
    return sections.map(({ row }) => {
      let dot = 0;
      for (let i = 0, at = row * dims; i < dims; i++) dot += q[i] * data[at + i];
      return dot / norms[row];
    });
  }

  private closest<S extends { row: number }>(query: ArrayLike<number>, sections: S[]): [S, number][] {
    if (query.length !== this.dims) return [];
    const scored = this.scores(query, sections);
    // Something is always closest, so in a larger vault only keep what stands
    // out from the rest. Models disagree on what a "good" score is.
    let floor = 0;
    if (scored.length >= FEW) {
      const { mean, spread } = usual(scored);
      floor = Math.max(0, mean + spread);
    }
    return sections
      .map((s, i): [S, number] => [s, scored[i]])
      .filter(([, score]) => score > floor)
      .sort((a, b) => b[1] - a[1]);
  }
}
