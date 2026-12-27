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

  const folder = folderOf(filters);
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
  const after = dayOf(filters, "after");
  const before = dayOf(filters, "before");
  if (after) add("n.date >= ?", after);
  if (before) add("n.date <= ?", before);
  // as one value, since SQLite takes only so many
  if (filters.paths) add("n.id in (select value from json_each(?))", JSON.stringify(idsOf(db, filters.paths)));
  if (filters.oneOf) {
    const any = filters.oneOf.map((f) => filterNotes(db, f));
    add(any.map((w) => w.sql || "1").join(" or ") || "0", ...any.flatMap((w) => w.bind));
  }
  return { sql: parts.map((p) => `(${p})`).join(" and "), bind };
}

/** "./Work//Clients/" is the folder "Work/Clients". "" is the whole vault. */
export const folderOf = (f: Filters) => (f.folder ?? "").split("/").filter((p) => p && p !== ".").join("/");

/** The limit as a full day that sorts correctly: "2024-03" is all of March. */
export function dayOf(f: Filters, edge: "after" | "before"): string | null {
  const text = f[edge]?.trim();
  if (!text) return null;
  const day = /^(\d{4}(?:-\d\d(?:-\d\d)?)?)(?:T.*)?$/.exec(text)?.[1];
  if (!day) throw new EngineError(`"${text}" isn't a date askvault understands. Use YYYY-MM-DD.`);
  return day + (edge === "after" ? "-01-01" : "-99-99").slice(day.length - 4);
}

/** The notes with these paths. A note with exactly that path goes before one that only differs in case or accents. */
function idsOf(db: Db, paths: string[]): number[] {
  if (!paths.length) return [];
  const exact = new Map<string, number>();
  const alike = new Map<string, number[]>();
  for (const [id, path] of rows<[number, string]>(db, "select id, path from note")) {
    exact.set(path, id);
    alike.set(fold(path), [...(alike.get(fold(path)) ?? []), id]);
  }
  return [...new Set(paths.flatMap((p) => exact.get(p) ?? alike.get(fold(p)) ?? []))];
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
