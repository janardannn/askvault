/** Everything the index can be asked. All of it runs on the device. */

import { cutLine, linkKey } from "./parse";
import { EngineError } from "./errors";
import { filterNotes, fold, type Where } from "./filters";
import type { ExactResult, Facets, Filters, ListQuery, NoteList, RelatedNote, SectionHit } from "./protocol";
import { count, rows, type Db } from "./schema";

const PER_NOTE = 3;
const EXACT_HITS = 100;
const SNIPPET = 300;

// ---- keyword search ---------------------------------------------------------

export const FILLER = new Set(
  ("a about after all also am an and any are as at be been before but by can could did do does doing done for from get got had has have " +
    "how i if in into is it its just like may me might more most my no not of on or our out over should so some such than that the " +
    "their them then there these they this those to up us was we were what when where which while who whom why will with would you your " +
    "find show tell note notes").split(" "),
);
export const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu;
// Chinese, Japanese, Thai and others don't put spaces between words
export const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
// characters the word index drops but people do search for: c++, c#, 50%, $20
export const SYMBOL = /[+#@$€£%*&=<>~^|\\]/;

export interface KeywordQuery {
  words: string[];
  any: string;
  all: string | null;
  phrase: string | null;
}

/** A search expression that can't be broken by anything typed. Null when there are no words in it. */
export function keywordQuery(text: string): KeywordQuery | null {
  const terms = fold(text).trim().split(/\s+/).slice(0, 60);
  const everything = terms.flatMap((t) => t.match(WORD) ?? []);
  if (!everything.length) return null;
  const useful = [...new Set(everything.filter((w) => !FILLER.has(w)))];
  const words = useful.length ? useful : [...new Set(everything)];
  // each word is quoted, which turns every operator into plain text
  const quote = (w: string[]) => `"${w.join(" ")}"`;
  // "next.js" also counts as those two words side by side
  const compounds = terms.flatMap((t) => {
    const parts = t.match(WORD) ?? [];
    return parts.length > 1 ? [quote(parts)] : [];
  });
  const tags = terms.flatMap((t) => (/^#[\p{L}\p{N}]/u.test(t) ? [`{tags} : ${quote(t.match(WORD)!)}`] : []));
  return {
    words,
    any: [...words.map((w) => quote([w])), ...compounds, ...tags].join(" OR "),
    all: words.length > 1 ? words.map((w) => quote([w])).join(" AND ") : null,
    phrase: everything.length > 1 ? quote(everything) : null,
  };
}

/** Section ids, best first. */
export function keywordSearch(db: Db, text: string, filters: Filters | undefined, limit: number): number[] {
  const where = filterNotes(db, filters);
  const query = keywordQuery(text);
  const ranked = query ? [...matchWords(db, query, where, limit)].sort((a, b) => b[1] - a[1]).map(([id]) => id) : [];
  const special = SYMBOL.test(text) || UNSPACED.test(text);
  if (ranked.length && !special) return ranked.slice(0, limit);
  const plain = byScore(plainSearch(db, text, where, ranked.length > 0)).slice(0, limit);
  return byScore(fuse([plain, ranked])).slice(0, limit);
}

function matchWords(db: Db, q: KeywordQuery, where: Where, limit: number): Map<number, number> {
  const scores = new Map<number, number>();
  // A stricter query repeats the words, and every repeat adds to the score. That
  // is what lifts sections with all the words, and the exact phrase above those.
  const strict = [q.all, q.phrase].filter(Boolean);
  for (let i = 0; i <= strict.length; i++) {
    const match = [q.any, ...strict.slice(0, i)].map((p) => `(${p})`).join(" AND ");
    const sql = where.sql
      ? `select fts.rowid, bm25(fts, 8, 5, 4, 2, 1) s from fts join section c on c.id = fts.rowid join note n on n.id = c.note
         where fts match ? and ${where.sql} order by s limit ?`
      : "select fts.rowid, bm25(fts, 8, 5, 4, 2, 1) s from fts where fts match ? order by s limit ?";
    for (const [id, s] of rows<[number, number]>(db, sql, [match, ...where.bind, limit]))
      scores.set(id, Math.max(scores.get(id) ?? 0, -s));
  }
  return scores;
}

/** Scores by section for matching the characters themselves, for text the word index can't find. */
export function plainSearch(db: Db, text: string, where: Where, onlySpecial: boolean): Map<number, number> {
  const whole = foldSame(text).trim().replace(/^["'“]|["'”]$/g, "");
  if (!whole) return new Map();
  const needles = new Set([whole]);
  for (const raw of whole.split(/\s+/).slice(0, 60)) {
    const term = raw.replace(/^["'([{]+|["')\]},.;:!?]+$/g, "");
    if (UNSPACED.test(term)) {
      const letters = [...term.replace(/[^\p{L}\p{N}\p{M}]/gu, "")];
      for (let i = 0; i + 1 < letters.length; i++) if (UNSPACED.test(letters[i] + letters[i + 1])) needles.add(letters[i] + letters[i + 1]);
      for (const word of letters.join("").match(/[a-z\d]{3,}/g) ?? []) needles.add(word); // "docker" in it, but not "oc" and "ck"
    } else if (onlySpecial ? SYMBOL.test(term) && term.length > 1 : term.length > 2 && !FILLER.has(term)) needles.add(term);
  }

  const scores = new Map<number, number>();
  eachNote(db, where, ({ id, title, path, text: body }) => {
    const low = foldSame(body);
    const name = foldSame(`${title}\n${path}`);
    const found = [...needles].filter((n) => name.includes(n) || low.includes(n));
    if (!found.length) return;
    const sections = rows<[number, number, number]>(db, "select id, from_char, to_char from section where note = ? order by id", [id]);
    sections.forEach(([section, from, to], i) => {
      const part = low.slice(from, to);
      let score = 0;
      for (const n of found) score += (part.includes(n) ? n.length : 0) + (i === 0 && name.includes(n) ? 2 * n.length : 0);
      if (score) scores.set(section, score);
    });
  });
  return scores;
}

/** Lower case that keeps every character in place, so positions stay valid. */
function foldSame(text: string): string {
  const s = text.normalize("NFC");
  const low = s.toLowerCase();
  return low.length === s.length ? low : [...s].map((c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join("");
}

function eachNote(db: Db, where: Where, visit: (n: { id: number; path: string; title: string; text: string }) => void) {
  const s = db.prepare(`select n.id, n.path, n.title, n.text from note n ${where.sql && "where " + where.sql} order by n.path`);
  try {
    if (where.bind.length) s.bind(where.bind);
    while (s.step()) visit({ id: s.getInt(0)!, path: s.getString(1)!, title: s.getString(2)!, text: s.getString(3)! });
  } finally {
    s.finalize();
  }
}

// ---- merging and results ----------------------------------------------------

/** Reciprocal rank fusion: positions are comparable between rankings, scores are not. */
export function fuse(rankings: number[][]): Map<number, number> {
  const scores = new Map<number, number>();
  for (const ranking of rankings)
    ranking.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (61 + i)));
  return scores;
}

export const byScore = (scores: Map<number, number>) =>
  [...scores].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([id]) => id);

/** The best sections of both rankings, with no note taking more than its share. */
export function mergeHits(db: Db, keyword: number[], meaning: number[], limit: number): SectionHit[] {
  const scores = fuse([keyword, meaning]);
  const [inKeyword, inMeaning] = [new Set(keyword), new Set(meaning)];
  const perNote = new Map<number, number>();
  const texts = new Map<number, [string, string]>();
  const hits: SectionHit[] = [];
  const section = db.prepare("select note, heading, start_line, end_line, from_char, to_char from section where id = ?");
  try {
    for (const id of byScore(scores)) {
      if (hits.length >= limit) break;
      if (!section.reset().bind([id]).step()) continue;
      const [note, heading, startLine, endLine, from, to] = section.get([]) as [number, string, number, number, number, number];
      const used = perNote.get(note) ?? 0;
      if (used >= PER_NOTE) continue;
      perNote.set(note, used + 1);
      if (!texts.has(note)) texts.set(note, rows<[string, string]>(db, "select path, text from note where id = ?", [note])[0]);
      const [path, text] = texts.get(note)!;
      hits.push({
        path,
        heading,
        startLine,
        endLine,
        text: text.slice(from, to),
        // first place in every ranking used is 1
        score: Math.round((scores.get(id)! * 61000) / (meaning.length ? 2 : 1)) / 1000,
        via: [...(inKeyword.has(id) ? ["keyword" as const] : []), ...(inMeaning.has(id) ? ["meaning" as const] : [])],
      });
    }
  } finally {
    section.finalize();
  }
  return hits;
}

// ---- exact matches, lists and facets ----------------------------------------

export function findExact(db: Db, text: string, filters?: Filters): ExactResult {
  const result: ExactResult = { matches: 0, notes: 0, hits: [] };
  const needle = foldSame(text.replace(/\r\n/g, "\n")).trim();
  if (!needle) return result;
  eachNote(db, filterNotes(db, filters), ({ path, text: body }) => {
    const low = foldSame(body);
    let at = low.indexOf(needle);
    if (at < 0) return;
    result.notes++;
    let line = 1;
    let start = 0; // where that line begins
    let listed = 0;
    for (; at >= 0; at = low.indexOf(needle, at + needle.length)) {
      result.matches++;
      if (result.hits.length >= EXACT_HITS) continue;
      for (let nl = body.indexOf("\n", start); nl >= 0 && nl < at; nl = body.indexOf("\n", start)) {
        line++;
        start = nl + 1;
      }
      if (line === listed) continue; // one entry per line, however often it matches
      listed = line;
      result.hits.push({ path, line, text: snippet(body, start, at) });
    }
  });
  return result;
}

/** The line around a match, cut down when it is very long. */
function snippet(text: string, lineStart: number, at: number): string {
  const nl = text.indexOf("\n", at);
  const lineEnd = nl < 0 ? text.length : nl;
  if (lineEnd - lineStart <= SNIPPET) return text.slice(lineStart, lineEnd).trim();
  const from = Math.max(lineStart, at - SNIPPET / 3);
  const to = Math.min(lineEnd, from + SNIPPET);
  return (from > lineStart ? "…" : "") + text.slice(from, to).trim() + (to < lineEnd ? "…" : "");
}

const SORTS = { date: "n.date desc, n.path", modified: "n.modified desc, n.path", size: "n.size desc, n.path", path: "n.path" };

export function listNotes(db: Db, query: ListQuery = {}): NoteList {
  const where = filterNotes(db, query);
  const from = `from note n ${where.sql && "where " + where.sql}`;
  const limit = Math.min(100, Math.max(1, Math.floor(query.limit ?? 100)));
  const notes = rows<[number, string, string, string, number, number]>(
    db,
    `select n.id, n.path, n.title, n.date, n.modified, n.size ${from} order by ${SORTS[query.sort ?? "modified"] ?? SORTS.modified} limit ? offset ?`,
    [...where.bind, limit, Math.max(0, Math.floor(query.offset ?? 0))],
  );
  return {
    total: count(db, `select count(*) ${from}`, where.bind),
    notes: notes.map(([id, path, title, date, modified, size]) => ({
      path,
      title,
      date,
      modifiedAt: new Date(modified).toISOString(),
      sizeKB: Math.round((size / 1024) * 10) / 10,
      tags: rows<[string]>(db, "select tag from tag where note = ? order by tag", [id]).map(([t]) => t),
    })),
  };
}

export function facets(db: Db): Facets {
  const folders = new Map<string, number>();
  for (const [path] of rows<[string]>(db, "select path from note")) {
    const parts = path.split("/").slice(0, -1);
    parts.forEach((_, i) => {
      const folder = parts.slice(0, i + 1).join("/");
      folders.set(folder, (folders.get(folder) ?? 0) + 1);
    });
  }
  // "project/alpha" counts towards "project", just as filtering by it does
  const tags = new Map<string, Set<number>>();
  for (const [tag, note] of rows<[string, number]>(db, "select tag, note from tag")) {
    const parts = tag.split("/");
    parts.forEach((_, i) => {
      const name = parts.slice(0, i + 1).join("/");
      if (!tags.has(name)) tags.set(name, new Set());
      tags.get(name)!.add(note);
    });
  }
  return {
    folders: [...folders].map(([path, notes]) => ({ path, notes })).sort((a, b) => a.path.localeCompare(b.path)),
    tags: [...tags].map(([tag, notes]) => ({ tag, notes: notes.size })).sort((a, b) => b.notes - a.notes || a.tag.localeCompare(b.tag)),
  };
}

// ---- finding notes by name --------------------------------------------------

interface Named {
  id: number;
  path: string;
  title: string;
}

/** The note a link or a loosely typed path means, or null. Prefers exact, then nearby, then shallow. */
export function resolveNote(db: Db, target: string, from = ""): Named | null {
  const exact = rows<[number, string, string]>(db, "select id, path, title from note where path = ?", [target])[0];
  if (exact) return { id: exact[0], path: exact[1], title: exact[2] };
  const key = linkKey(target);
  if (!key) return null;
  const folder = (path: string) => path.split("/").slice(0, -1).join("/");
  const rank = (path: string, k: string) => (k === key ? 0 : folder(path) === folder(from) ? 1 : 1 + path.split("/").length);
  const best = rows<[number, string, string, string]>(db, "select id, path, title, key from note where name = ?", [key.split("/").at(-1)!])
    .filter(([, , , k]) => k === key || k.endsWith("/" + key))
    .sort((a, b) => rank(a[1], a[3]) - rank(b[1], b[3]) || a[1].localeCompare(b[1]))[0];
  return best ? { id: best[0], path: best[1], title: best[2] } : null;
}

/** Links, then backlinks, then whatever `similar` suggests. */
export function relatedNotes(db: Db, path: string, limit: number, similar: (note: number, limit: number) => number[]): RelatedNote[] {
  const note = resolveNote(db, path);
  if (!note) throw new EngineError(`There is no note at "${path}". It may have been moved or deleted.`);
  const found = new Map<number, RelatedNote>();
  const add = (n: Named | null, why: RelatedNote["why"]) => {
    if (n && n.id !== note.id && !found.has(n.id)) found.set(n.id, { path: n.path, title: n.title, why });
  };
  const inOrder = (list: (Named | null)[]) => list.filter((n) => n !== null).sort((a, b) => a.path.localeCompare(b.path));

  const targets = rows<[string]>(db, "select target from link where note = ?", [note.id]);
  for (const n of inOrder(targets.map(([t]) => resolveNote(db, t, note.path)))) add(n, "links to");
  const name = linkKey(note.path).split("/").at(-1)!;
  const sources = rows<[number, string, string, string]>(
    db,
    "select n.id, n.path, n.title, l.target from link l join note n on n.id = l.note where l.name = ?",
    [name],
  ).filter(([, from, , target]) => resolveNote(db, target, from)?.id === note.id);
  for (const n of inOrder(sources.map(([id, p, title]) => ({ id, path: p, title })))) add(n, "linked from");

  for (const id of similar(note.id, limit + found.size)) {
    const n = rows<[string, string]>(db, "select path, title from note where id = ?", [id])[0];
    if (n) add({ id, path: n[0], title: n[1] }, "similar");
  }
  return [...found.values()].slice(0, limit);
}

/** Notes that share this one's most telling words. Used when search by meaning is off. */
export function similarByWords(db: Db, note: number, limit: number): number[] {
  const [title, text] = rows<[string, string]>(db, "select title, text from note where id = ?", [note])[0];
  const headings = rows<[string]>(db, "select heading from section where note = ?", [note]).map(([h]) => h);
  const tags = rows<[string]>(db, "select tag from tag where note = ?", [note]).map(([t]) => t);
  const words = (s: string) => (fold(s).match(WORD) ?? []).filter((w) => !FILLER.has(w) && (w.length > 2 || UNSPACED.test(w)));
  const times = new Map<string, number>();
  for (const w of words(text)) times.set(w, (times.get(w) ?? 0) + 1);
  const frequent = [...times].sort((a, b) => b[1] - a[1]).map(([w]) => w);
  const terms = [...new Set([...words([title, ...headings, ...tags].join(" ")).slice(0, 15), ...frequent])].slice(0, 30);
  if (!terms.length) return [];

  const best = new Map<number, number>();
  const found = rows<[number, number]>(
    db,
    `select c.note, bm25(fts, 8, 5, 4, 2, 1) s from fts join section c on c.id = fts.rowid where fts match ? order by s limit 200`,
    [terms.map((t) => `"${t}"`).join(" OR ")],
  );
  for (const [id, s] of found) if (!best.has(id)) best.set(id, -s);
  // sharing one common word is not being similar
  const enough = (best.get(note) ?? 0) * 0.2;
  return byScore(best).filter((id) => id !== note && best.get(id)! >= enough).slice(0, limit);
}

// ---- reading in pages -------------------------------------------------------

const PAGE = 12_000;

/** Cut text at line ends into pages that join back to exactly the same text. */
export function toPages(text: string): string[] {
  const pages: string[] = [];
  for (let from = 0; from < text.length; ) {
    let to = Math.min(from + PAGE, text.length);
    if (to < text.length) {
      const line = from + text.slice(from, to).lastIndexOf("\n") + 1; // only in this page, since a line can be millions of characters long
      // one line longer than a page has to be cut inside
      if (line > from + PAGE / 4) to = line;
      else for (const [, end] of cutLine(text, to - 200, text.length)) {
        to = end;
        break;
      }
    }
    pages.push(text.slice(from, to));
    from = to;
  }
  return pages.length ? pages : [""];
}
