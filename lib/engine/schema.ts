/** The index database. Everything but the vectors can be rebuilt from the notes for free. */

import type { Database } from "@sqlite.org/sqlite-wasm";

export type Db = Database;

/** Raise this whenever a table or the way notes are split changes. */
const VERSION = 1;

const TABLES = `
create table meta(key text primary key, value) without rowid;
create table note(
  id integer primary key, path text not null unique, key text not null, name text not null,
  title text not null, date text not null, modified integer not null, size integer not null, text text not null
);
create index note_name on note(name);
create index note_date on note(date);
create table section(
  id integer primary key autoincrement, note integer not null, heading text not null,
  start_line integer not null, end_line integer not null, from_char integer not null, to_char integer not null,
  hash text, tokens integer not null
);
create index section_note on section(note);
create index section_hash on section(hash);
create table tag(tag text not null, note integer not null, primary key(tag, note)) without rowid;
create index tag_note on tag(note);
create table link(note integer not null, target text not null, name text not null, primary key(note, target)) without rowid;
create index link_name on link(name);
create virtual table fts using fts5(
  title, heading, tags, path, body, content='', contentless_delete=1,
  tokenize="porter unicode61 remove_diacritics 2 categories 'L* N* M* Co'"
);
`;
// vectors cost money, so they are kept by content and survive a rebuild
const VECTORS = `
create table if not exists vector(model text not null, hash text not null, data blob not null);
create unique index if not exists vector_key on vector(model, hash);
`;

export function prepareDb(db: Db): void {
  db.exec("pragma synchronous = normal; pragma temp_store = memory; pragma cache_size = -32000;");
  if (db.selectValue("pragma user_version") !== VERSION) resetIndex(db);
  db.exec(VECTORS);
}

/** Empty the index but keep the vectors. */
export function resetIndex(db: Db): void {
  db.transaction(() => {
    for (const t of ["fts", "link", "tag", "section", "note", "meta"]) db.exec(`drop table if exists ${t}`);
    db.exec(TABLES);
    db.exec(`pragma user_version = ${VERSION}`);
  });
}

export function getMeta<T extends string | number>(db: Db, key: string): T | null {
  return (db.selectValue("select value from meta where key = ?", [key]) as T | undefined) ?? null;
}
export function setMeta(db: Db, key: string, value: string | number): void {
  db.exec({ sql: "insert or replace into meta values(?, ?)", bind: [key, value] });
}

type Bind = (string | number | null)[];
const some = (bind: Bind) => (bind.length ? bind : undefined); // SQLite refuses an empty list
/** Rows as arrays, typed by the caller. */
export function rows<T extends unknown[]>(db: Db, sql: string, bind: Bind = []): T[] {
  return db.selectArrays(sql, some(bind)) as unknown as T[];
}
export function count(db: Db, sql: string, bind: Bind = []): number {
  return Number(db.selectValue(sql, some(bind)) ?? 0);
}

/** SQLite's codes for a corrupt file and for a file that isn't a database. */
export function isDamaged(err: unknown): boolean {
  const code = (err as { resultCode?: number })?.resultCode;
  return code !== undefined && [11, 26].includes(code & 0xff);
}
