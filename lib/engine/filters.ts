/** Turn the user's filters into conditions on the note table, aliased `n`. */

import { EngineError } from "./errors";
import type { Filters } from "./protocol";
import { rows, type Db } from "./schema";

export interface Where {
  sql: string; // "" when there is nothing to filter
  bind: (string | number)[];
}

/** Compare names regardless of case and of how accents are stored. */
export const fold = (s: string) => s.normalize("NFC").toLowerCase();

export function filterNotes(db: Db, filters: Filters = {}): Where {
  const parts: string[] = [];
  const bind: (string | number)[] = [];
  const add = (sql: string, ...values: (string | number)[]) => {
    parts.push(sql);
    bind.push(...values);
  };

  const folder = filters.folder?.trim().replace(/^(\.?\/)+|\/+$/g, "");
  if (folder) {
    const real = realFolders(db, folder);
    // "0" is the character after "/", so this range is everything below the folder
    if (real.length) add(real.map(() => "(n.path >= ? and n.path < ?)").join(" or "), ...real.flatMap((f) => [f + "/", f + "0"]));
    else add("0");
  }
  for (const raw of filters.tags ?? []) {
    const tag = fold(raw.trim().replace(/^#/, "").replace(/\/+$/, ""));
    if (tag)
      add("exists(select 1 from tag t where t.note = n.id and (t.tag = ? or (t.tag >= ? and t.tag < ?)))", tag, tag + "/", tag + "0");
  }
  const after = day(filters.after);
  const before = day(filters.before);
  if (after) add("n.date >= ?", after);
  if (before) add("n.date <= ?", before.length < 10 ? before + "-99" : before); // "2024-03" means all of March
  return { sql: parts.map((p) => `(${p})`).join(" and "), bind };
}

function day(value?: string): string | null {
  const text = value?.trim();
  if (!text) return null;
  const m = /^(\d{4}(?:-\d\d(?:-\d\d)?)?)(?:T.*)?$/.exec(text);
  if (!m) throw new EngineError(`"${text}" isn't a date askvault understands. Use YYYY-MM-DD.`);
  return m[1];
}

function realFolders(db: Db, folder: string): string[] {
  const wanted = fold(folder);
  const depth = folder.split("/").length;
  const found = new Set<string>();
  for (const [path] of rows<[string]>(db, "select path from note")) {
    const parts = path.split("/");
    const start = parts.slice(0, depth).join("/");
    if (parts.length > depth && !found.has(start) && fold(start) === wanted) found.add(start);
  }
  return [...found];
}
