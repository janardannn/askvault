/** Keep the index in step with the folder, touching only what changed. */

import { canStillRead, isLeftOut, walkNotes } from "../vault-browser";
import { cleanText, countTokens, linkKey, parseNote } from "./parse";
import { resetIndex, rows, setMeta, type Db } from "./schema";

const READERS = 32;
const BATCH = 100;

export interface SyncOptions {
  db: Db;
  root: FileSystemDirectoryHandle;
  /** Read again before every write, since the user can change it during a sync. */
  excluded: () => string[];
  /** Set to compare what the notes say, where their dates can't be trusted. Remembers a hash of each. */
  texts?: Map<string, string>;
  /** Start from an empty index, once the folder has proved readable. */
  rebuild?: boolean;
  onProgress?: (done: number, total: number) => void;
  /** Throws when the engine has been stopped, so nothing touches a closed database. */
  check?: () => void;
}

interface Read {
  path: string;
  modified: number;
  size: number;
  text: string;
}

/** Resolves to the notes that couldn't be read. Rejects, changing nothing, when the folder can't be walked. */
export async function syncIndex(opts: SyncOptions): Promise<string[]> {
  const { db, root } = opts;
  const check = opts.check ?? (() => {});
  const files = await walkNotes(root, opts.excluded());
  const failed: string[] = [];
  const stats: { path: string; file: File; modified?: number }[] = [];
  const attempt = async (path: string, read: () => Promise<void>) => {
    try {
      await read();
    } catch (err) {
      if (!(await canStillRead(root))) throw err;
      failed.push(path);
    }
  };
  await pool(files, READERS, ({ path, handle }) =>
    attempt(path, async () => void stats.push({ path, file: await handle.getFile() })),
  );
  check();

  if (opts.rebuild) resetIndex(db);
  const known = new Map(
    rows<[string, number, number, number]>(db, "select path, id, modified, size from note").map(([p, ...rest]) => [p, rest]),
  );
  const present = new Set(files.map((f) => f.path));
  const gone = [...known].filter(([path]) => !present.has(path)).map(([, [id]]) => id);
  const isOld = ({ path, file }: (typeof stats)[number]) => {
    const old = known.get(path);
    return !old || (!opts.texts && (old[1] !== file.lastModified || old[2] !== file.size));
  };
  const changed = stats.filter(isOld);
  if (opts.texts) {
    const { texts } = opts;
    await pool(stats.filter((s) => !isOld(s)), READERS, (s) =>
      attempt(s.path, async () => {
        const text = cleanText(await s.file.text());
        check();
        const now = hashText(text);
        const before = texts.get(s.path) ?? hashText(rows<[string]>(db, "select text from note where path = ?", [s.path])[0]?.[0] ?? "");
        texts.set(s.path, now);
        if (now !== before) changed.push({ ...s, modified: Date.now() }); // its own date is from before
      }),
    );
    check();
  }

  if (changed.length) opts.onProgress?.(0, changed.length);
  // removals go with the first batch, so a moved note is never listed twice
  let removals = gone;
  for (let i = 0; i < changed.length || removals.length; i += BATCH) {
    const batch: Read[] = [];
    await pool(changed.slice(i, i + BATCH), READERS, ({ path, file, modified }) =>
      attempt(path, async () => void batch.push({ path, modified: modified ?? file.lastModified, size: file.size, text: await file.text() })),
    );
    check();
    const wanted = batch.filter((n) => !isLeftOut(n.path, opts.excluded()));
    db.transaction(() => {
      removeNotes(db, removals);
      removeNotes(db, wanted.flatMap((n) => known.get(n.path)?.[0] ?? []));
      addNotes(db, wanted);
    });
    removals = [];
    opts.onProgress?.(Math.min(i + BATCH, changed.length), changed.length);
  }
  setMeta(db, "updated", Date.now());
  return failed.sort();
}

/** Run `work` over every item, a few at a time. After an error, what has started still finishes. */
export async function pool<T>(items: T[], size: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const errors: unknown[] = [];
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length && !errors.length) await work(items[next++]).catch((err) => errors.push(err));
    }),
  );
  if (errors.length) throw errors[0];
}

export function removeNotes(db: Db, ids: number[]): void {
  for (const id of ids) {
    db.exec({ sql: "delete from fts where rowid in (select id from section where note = ?)", bind: [id] });
    for (const table of ["section", "tag", "link"]) db.exec({ sql: `delete from ${table} where note = ?`, bind: [id] });
    db.exec({ sql: "delete from note where id = ?", bind: [id] });
  }
}

function addNotes(db: Db, notes: Read[]): void {
  const add = {
    note: db.prepare("insert into note(path, key, name, title, date, modified, size, text) values(?,?,?,?,?,?,?,?) returning id"),
    section: db.prepare(
      "insert into section(note, heading, start_line, end_line, from_char, to_char, hash, tokens) values(?,?,?,?,?,?,?,?) returning id",
    ),
    fts: db.prepare("insert into fts(rowid, title, heading, tags, path, body) values(?,?,?,?,?,?)"),
    tag: db.prepare("insert into tag values(?,?)"),
    link: db.prepare("insert into link values(?,?,?)"),
  };
  type Statement = typeof add.note;
  const insert = (s: Statement, values: (string | number | null)[]) => {
    s.bind(values).step();
    const id = s.columnCount ? s.getInt(0)! : 0;
    s.reset();
    return id;
  };
  try {
    for (const n of notes) {
      const note = parseNote(n.path, n.text);
      const key = linkKey(n.path);
      const file = n.path.split("/").at(-1)!.replace(/\.md$/i, "");
      const id = insert(add.note, [
        n.path, key, lastPart(key), note.title, note.date ?? localDate(n.modified), n.modified, n.size, note.text,
      ]);
      const names = [...new Set([note.title, file, ...note.aliases])].join(" \n ");
      const folder = n.path.split("/").slice(0, -1).join(" ");
      for (const s of note.sections) {
        const input = embedInput(note.title, s.heading, s.text);
        const section = insert(add.section, [
          id, s.heading, s.startLine, s.endLine, s.from, s.to, input ? hashText(input) : null, countTokens(input),
        ]);
        insert(add.fts, [section, names, s.headings.join(" \n "), note.tags.join(" \n "), folder, s.text]);
      }
      for (const t of note.tags) insert(add.tag, [t, id]);
      for (const l of note.links) insert(add.link, [id, l, lastPart(l)]);
    }
  } finally {
    for (const s of Object.values(add)) s.finalize();
  }
}

const lastPart = (key: string) => key.split("/").at(-1)!;

/** YYYY-MM-DD on the user's own calendar. */
export function localDate(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

// pasted images and the like: no meaning in them, and they would cost real money
const ENCODED = /[A-Za-z0-9+/=]{200,}/g;

/**
 * What an embedding model gets to see of a section. "We chose the second option"
 * means little without the note's name. Its folder is left out, so that moving
 * a folder doesn't send everything in it again.
 */
export function embedInput(title: string, heading: string, text: string): string {
  const words = text.replace(ENCODED, "").trim();
  const named = heading === title || heading.startsWith(`${title} > `);
  return words && [named ? "" : title, heading, words].filter(Boolean).join("\n\n");
}

/** A 106-bit content hash (two rounds of cyrb53). Fast, and only used to spot identical text. */
export function hashText(text: string): string {
  return [0x9e3779b9, 0x51ab3f77]
    .map((seed) => {
      let a = 0xdeadbeef ^ seed;
      let b = 0x41c6ce57 ^ seed;
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        a = Math.imul(a ^ c, 2654435761);
        b = Math.imul(b ^ c, 1597334677);
      }
      a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
      b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
      return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
    })
    .join("-");
}
