/** Prompts for the `/` list: built in, the person's own, and notes in a folder of the vault. */

import { announceChange, nextEdit } from "./db";
import type { NoteMeta } from "./engine/protocol";
import { safeId } from "./storage/records";
import { stored, useStored } from "./use-stored";
import { isLeftOut } from "./vault-browser";

export interface Prompt {
  id: string;
  name: string;
  /** May hold blanks: {{today}}, {{note}}, or any other name. */
  text: string;
  about?: string;
  source: "built-in" | "own" | "vault";
  /** The note it comes from, for one from the vault. */
  path?: string;
}

const builtIn = (id: string, name: string, about: string, text: string): Prompt => ({ id: `built-in:${id}`, name, about, text, source: "built-in" });

/** Ids are saved when a prompt is hidden, so they must never change. */
export const BUILT_IN: Prompt[] = [
  builtIn("summary", "Summarise a note", "The main points, and what is still open", "Summarise {{note}}. Start with the main points, then what was decided, then what is still open. Keep names, numbers and dates exactly as they are written."),
  builtIn("compare", "Compare two notes", "What they share, and where they differ", "Compare {{note}} with {{other note}}. What do they agree on, where do they differ, and what does only one of them say?"),
  builtIn("related", "Find related notes", "What belongs together but isn't linked yet", "Which of my notes belong with {{note}}? Look for the same subject, people or problem, also where there is no link yet. Say in a few words why each one fits."),
  builtIn("open", "Open questions and loose ends", "What was never settled", "What is still open about {{topic}}? List the questions, the undecided points and the things I said I would come back to, with the note each one is in. Leave out what a later note has settled."),
  builtIn("tasks", "Tasks from recent notes", "Everything to do from the last two weeks", "Today is {{today}}. Find what I still have to do in my notes from the last 14 days: boxes that aren't ticked, and things I wrote that I would do. Make one checklist, the most urgent first, with the note behind each task."),
  builtIn("week", "Weekly review", "What got done, what is stuck, what is next", "Look back at my week, {{week}}. What did I work on, what got finished, what is stuck, and what did I learn? End with three things worth doing next."),
  builtIn("resume", "Pick up where I left off", "What you were busy with last", "What did I write on {{yesterday}} and in the days before it? Tell me where I left off, and what to pick up first today."),
  builtIn("meeting", "Prepare for a meeting", "What you know about someone, and what is open", "I am about to meet {{person}}, and today is {{today}}. From my notes: what did we last talk about, what did each of us promise, and what is still open between us? End with what I should bring up."),
  builtIn("decisions", "Decisions and why", "What was decided, when, and the reasons", "List the decisions in my notes about {{topic}}: what was decided, when, why, and what else was considered. Say so when a later note changed one."),
  builtIn("change", "What changed over time", "How your notes on a topic moved on", "How have my notes on {{topic}} changed over time? Go from the oldest to the newest, with the date and the note for each step, and end with where things stand now."),
  builtIn("contradictions", "Where my notes disagree", "Both sides, with their dates", "Where do my notes about {{topic}} contradict each other? Quote both sides with their dates, and say which one is newer."),
  builtIn("explain", "Explain it like I forgot", "From simple to detailed, using only your notes", "Explain {{topic}} to me as if I had forgotten all about it, using only my notes. Start with the simplest version, then add the details. Say which parts my notes don't explain."),
  builtIn("quotes", "Quotes about a topic", "Your own words, exactly as written", "Find what my notes say about {{topic}}, word for word. Give each quote exactly as it is written, with its note and date. Don't change or shorten anything inside a quote."),
];

// ---- the person's own -------------------------------------------------------

export const MOST_PROMPTS = 200;
export const LONGEST_NAME = 80;
/** In characters, for one of the person's own and for one from the vault. */
export const LONGEST_PROMPT = 20_000;

/** `at` is when it last changed. */
interface Changed {
  id: string;
  at: number;
}
interface OwnPrompt extends Changed {
  name: string;
  text: string;
  /** Where it is in the list, from 0. */
  place: number;
}

/** What is kept in this browser and copied to the person's own places. */
export interface SavedPrompts {
  /** The last change to any of this. 0 when nothing was ever saved. */
  at: number;
  own: OwnPrompt[];
  /** Deleted ones, so that a copy elsewhere can't bring them back. */
  removed: Changed[];
  /** Built-in ones that don't show in the list. */
  hidden: string[];
  hiddenAt: number;
}

const LAST = 8.64e15; // the last moment a Date can hold
const time = (v: unknown) => (typeof v === "number" && v >= 0 && v <= LAST ? v : 0);
const list = (v: unknown) => (Array.isArray(v) ? v : []) as Partial<Record<keyof OwnPrompt, unknown>>[];

/** For every id, the version that changed last. Which one comes first makes no difference. */
function latest<T extends Changed>(items: T[]): T[] {
  const found = new Map<string, T>();
  for (const item of items) {
    const other = found.get(item.id);
    if (!other || item.at > other.at || (item.at === other.at && JSON.stringify(item) > JSON.stringify(other))) found.set(item.id, item);
  }
  return [...found.values()];
}

/** Makes sense of whatever was saved. Equal prompts always come out as equal JSON. */
function tidy(saved: unknown): SavedPrompts {
  const { at, own, removed, hidden, hiddenAt } = (saved ?? {}) as Partial<Record<keyof SavedPrompts, unknown>>;
  const isId = (id: unknown): id is string => safeId.safeParse(id).success;
  const prompts = list(own).flatMap((p, i): OwnPrompt[] =>
    isId(p?.id) && typeof p.name === "string" && typeof p.text === "string"
      ? [{ id: p.id, at: time(p.at), name: p.name, text: p.text, place: typeof p.place === "number" && Number.isFinite(p.place) ? p.place : i }]
      : [],
  );
  const gone = list(removed).flatMap((r): Changed[] => (isId(r?.id) ? [{ id: r.id, at: time(r.at) }] : []));
  const next = {
    own: latest(prompts).sort((a, b) => a.place - b.place || (a.id < b.id ? -1 : 1)),
    removed: latest(gone).sort((a, b) => (a.id < b.id ? -1 : 1)),
    hidden: [...new Set((Array.isArray(hidden) ? hidden : []).filter((id) => typeof id === "string"))].sort() as string[],
    hiddenAt: time(hiddenAt),
  };
  const times = [...next.own, ...next.removed].map((x) => x.at);
  return { at: Math.max(time(at), next.own.length ? 1 : 0, next.hiddenAt, ...times), ...next };
}

const saved = stored<SavedPrompts>("askvault.prompts.v1", tidy);

export const loadPrompts = saved.get;
/** Follows changes made here, in another tab and by a sync. */
export const useSavedPrompts = () => useStored(saved);

/** `announce` tells storage there is something to copy. Off for what came from there. */
export function savePrompts(next: SavedPrompts, { announce = true } = {}): void {
  try {
    saved.set(next);
  } catch {
    throw new Error("Your browser has no room left for more prompts. Delete one you don't use, then try again.");
  }
  if (announce) announceChange();
}

/** Always builds on what is saved now, which a sync or another tab may just have changed. */
function change(next: (now: SavedPrompts, at: number) => Partial<SavedPrompts>): void {
  const now = loadPrompts();
  const at = nextEdit(now.at);
  savePrompts({ ...now, ...next(now, at), at });
}

const sameContents = (a: SavedPrompts, b: SavedPrompts) => JSON.stringify({ ...a, at: 0 }) === JSON.stringify({ ...b, at: 0 });

/**
 * Puts two versions together, so that prompts written in two browsers are all
 * kept. Has the time of the version it is equal to, or a new one for a mix.
 */
export function mergePrompts(one: SavedPrompts, other: SavedPrompts): SavedPrompts {
  const [a, b] = [tidy(one), tidy(other)];
  const removed = latest([...a.removed, ...b.removed]);
  const goneAt = new Map(removed.map((r) => [r.id, r.at]));
  const own = latest([...a.own, ...b.own]).filter((p) => p.at > (goneAt.get(p.id) ?? -1));
  const later = a.hiddenAt > b.hiddenAt || (a.hiddenAt === b.hiddenAt && JSON.stringify(a.hidden) > JSON.stringify(b.hidden)) ? a : b;
  const both = tidy({ own, removed, hidden: later.hidden, hiddenAt: later.hiddenAt });
  const newer = a.at >= b.at ? a : b;
  if (sameContents(both, newer) && (a.at !== b.at || sameContents(a, b))) return newer;
  return { ...both, at: nextEdit(a.at, b.at) };
}

export const ownPrompts = ({ own }: SavedPrompts): Prompt[] => own.map(({ id, name, text }) => ({ id, name, text, source: "own" }));
export const shownBuiltIn = ({ hidden }: SavedPrompts): Prompt[] => BUILT_IN.filter((p) => !hidden.includes(p.id));

const fold = (s: string) => s.normalize("NFC").toLowerCase();

function shorten(name: string, most: number): string {
  const letters = [...name];
  return letters.length > most ? `${letters.slice(0, most - 1).join("").trimEnd()}…` : name;
}

/** The name on one line, with a number when another prompt already has it. Without a name, the text's first words. */
function nameFor(name: string, text: string, now: SavedPrompts, id?: string): string {
  const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
  const wanted = oneLine(name) || oneLine(text);
  const taken = new Set([...now.own.filter((p) => p.id !== id), ...shownBuiltIn(now)].map((p) => fold(p.name)));
  for (let n = 1; ; n++) {
    const end = n === 1 ? "" : ` ${n}`;
    const free = shorten(wanted, LONGEST_NAME - end.length) + end;
    if (!taken.has(fold(free))) return free;
  }
}

function checkText(text: string): void {
  if (!text.trim()) throw new Error("This prompt is empty. Write something in it first.");
  if (text.length > LONGEST_PROMPT)
    throw new Error(`This prompt has ${text.length.toLocaleString("en-US")} characters, and the most is ${LONGEST_PROMPT.toLocaleString("en-US")}. Make it shorter, or put the long part in a note and link that note with [[.`);
}

/** Adds one of the person's own, and returns it. Throws an error written for the person when it can't be kept. */
export function addPrompt(name: string, text: string): Prompt {
  checkText(text);
  const now = loadPrompts();
  if (now.own.length >= MOST_PROMPTS) throw new Error(`You already have ${MOST_PROMPTS} prompts, which is the most askvault keeps. Delete one you don't use first.`);
  const added = { id: crypto.randomUUID(), name: nameFor(name, text, now), text };
  change(({ own }, at) => ({ own: [...own, { ...added, at, place: (own.at(-1)?.place ?? -1) + 1 }] }));
  return { ...added, source: "own" };
}

/** Throws like `addPrompt`. One that was deleted elsewhere in the meantime is added again. */
export function changePrompt(id: string, name: string, text: string): void {
  const before = loadPrompts().own.find((p) => p.id === id);
  if (!before) return void addPrompt(name, text);
  if (before.name === name && before.text === text) return;
  checkText(text);
  change((now, at) => ({ own: now.own.map((p) => (p.id === id ? { ...p, name: nameFor(name, text, now, id), text, at } : p)) }));
}

export function removePrompt(id: string): void {
  change(({ own, removed }, at) => ({ own: own.filter((p) => p.id !== id), removed: [...removed, { id, at }] }));
}

/** One place up (-1) or down (1). */
export function movePrompt(id: string, by: -1 | 1): void {
  const { own } = loadPrompts();
  const from = own.findIndex((p) => p.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= own.length) return;
  const order = own.filter((p) => p.id !== id);
  order.splice(to, 0, own[from]);
  change((_, at) => ({ own: order.map((p, place) => (p.place === place ? p : { ...p, place, at })) }));
}

export function showBuiltIn(id: string, shown: boolean): void {
  change(({ hidden }, hiddenAt) => ({ hidden: shown ? hidden.filter((h) => h !== id) : [...new Set([...hidden, id])], hiddenAt }));
}

// ---- from the vault ---------------------------------------------------------

/** Every note in the folder and below it, without its text. */
export function promptsIn(folder: string, notes: NoteMeta[], excluded: string[]): Prompt[] {
  const start = `${fold(folder)}/`;
  return notes
    .filter((n) => fold(n.path).startsWith(start) && !isLeftOut(n.path, excluded))
    .map((n) => ({ id: `vault:${n.path}`, name: n.title, about: n.path, text: "", source: "vault", path: n.path }));
}

/** The note without the properties at its top. */
export function withoutProperties(note: string): string {
  const text = note.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  return text.replace(/^---[ \t]*\n(?:[^]*?\n)??(?:---|\.\.\.)[ \t]*(?:\n|$)/, "").trim();
}

// ---- blanks -----------------------------------------------------------------

interface Blank {
  start: number;
  end: number;
  name: string;
}

/** Where fenced code is. {{…}} in there belongs to the code, so it is never filled in or stopped at. */
function fencedCode(text: string): [start: number, end: number][] {
  const found: [number, number][] = [];
  let open: { mark: string; start: number } | null = null;
  let at = 0;
  for (const line of text.split("\n")) {
    const fence = /^[\s>]*(`{3,}|~{3,})(.*)$/.exec(line);
    const next = at + line.length + 1;
    if (open && fence?.[1].startsWith(open.mark) && !fence[2].trim()) {
      found.push([open.start, next]);
      open = null;
    } else if (!open && fence && !(fence[1][0] === "`" && fence[2].includes("`"))) open = { mark: fence[1], start: at };
    at = next;
  }
  if (open) found.push([open.start, at]);
  return found;
}

/** Every {{blank}}, in order. */
export function blanksIn(text: string): Blank[] {
  if (!text.includes("{{")) return [];
  const code = fencedCode(text);
  return [...text.matchAll(/\{\{([^{}\n]+)\}\}/g)]
    .map((m) => ({ start: m.index, end: m.index + m[0].length, name: m[1].trim() }))
    .filter(({ start, name }) => name && !code.some(([from, to]) => start >= from && start < to));
}

const day = (d: Date, by = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + by, d.getHours(), d.getMinutes(), d.getSeconds());
const inWords = (d: Date, options: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-US", options);

/** `first` is the weekday a week starts on, and the day `decides` days later says which year the week belongs to. */
function weekOf(d: Date, first: number, decides: number): { year: number; week: number } {
  const deciding = day(d, decides - ((d.getDay() - first + 7) % 7));
  const year = deciding.getFullYear();
  const days = (Date.UTC(year, deciding.getMonth(), deciding.getDate()) - Date.UTC(year, 0, 1)) / 86_400_000;
  return { year, week: Math.floor(days / 7) + 1 };
}

const FORMAT = /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|Do|DD|D|dddd|ddd|GGGG|gggg|WW|ww|W|w|Q|HH|H|hh|h|mm|m|ss|s|A|a/g;

const pad = (n: number) => String(n).padStart(2, "0");
const ending = (date: number) => (date > 10 && date < 14 ? "th" : (["th", "st", "nd", "rd"][date % 10] ?? "th"));
const isoWeek = (d: Date) => weekOf(d, 1, 3);
const englishWeek = (d: Date) => weekOf(d, 0, 6);
const hour12 = (d: Date) => d.getHours() % 12 || 12;

const PARTS: Record<string, (d: Date) => string | number> = {
  YYYY: (d) => d.getFullYear(),
  YY: (d) => pad(d.getFullYear() % 100),
  Q: (d) => Math.floor(d.getMonth() / 3) + 1,
  MMMM: (d) => inWords(d, { month: "long" }),
  MMM: (d) => inWords(d, { month: "short" }),
  MM: (d) => pad(d.getMonth() + 1),
  M: (d) => d.getMonth() + 1,
  Do: (d) => d.getDate() + ending(d.getDate()),
  DD: (d) => pad(d.getDate()),
  D: (d) => d.getDate(),
  dddd: (d) => inWords(d, { weekday: "long" }),
  ddd: (d) => inWords(d, { weekday: "short" }),
  GGGG: (d) => isoWeek(d).year,
  WW: (d) => pad(isoWeek(d).week),
  W: (d) => isoWeek(d).week,
  gggg: (d) => englishWeek(d).year,
  ww: (d) => pad(englishWeek(d).week),
  w: (d) => englishWeek(d).week,
  HH: (d) => pad(d.getHours()),
  H: (d) => d.getHours(),
  hh: (d) => pad(hour12(d)),
  h: hour12,
  mm: (d) => pad(d.getMinutes()),
  m: (d) => d.getMinutes(),
  ss: (d) => pad(d.getSeconds()),
  s: (d) => d.getSeconds(),
  A: (d) => (d.getHours() < 12 ? "AM" : "PM"),
  a: (d) => (d.getHours() < 12 ? "am" : "pm"),
};

/** The date formats Obsidian's own templates use. Text in [ ] stays as it is. */
const inFormat = (d: Date, format: string): string => format.replace(FORMAT, (part, literal?: string) => literal ?? String(PARTS[part](d)));

const DAY = "YYYY-MM-DD";

/** What a blank stands for, or null when that isn't known. `linked` is for one inside [[ ]], where only a name fits. */
function valueOf(blank: string, today: Date, note: string | undefined, linked: boolean): string | null {
  const [, before, format] = /^([^:]*)(?::([^]*))?$/.exec(blank)!;
  const name = before.trim().toLowerCase();
  const wanted = format?.trim();
  const withWeekday = linked ? DAY : `dddd ${DAY}`;
  switch (name) {
    case "today":
      return inFormat(today, wanted || withWeekday);
    case "yesterday":
      return inFormat(day(today, -1), wanted || withWeekday);
    // these two are Obsidian's own, so they give what Obsidian gives
    case "date":
      return inFormat(today, wanted || DAY);
    case "time":
      return inFormat(today, wanted || "HH:mm");
  }
  if (wanted !== undefined) return null;
  const target = note?.replace(/^\[\[|\]\]$/g, "");
  switch (name) {
    case "week": {
      const monday = day(today, -((today.getDay() + 6) % 7));
      return `${inFormat(monday, withWeekday)} to ${inFormat(day(monday, 6), withWeekday)}`;
    }
    case "month":
      return inFormat(today, "MMMM YYYY");
    case "note":
      return (linked ? target : note) ?? null;
    case "title":
      return (linked ? target : target?.split(/[#|]/)[0].split("/").at(-1)!.replace(/\.md$/i, "")) ?? null;
  }
  return null;
}

/** Fills in {{today}}, {{note}} and their like. What isn't known stays as a blank. */
export function fillBlanks(text: string, known: { today: Date; /** A token such as "[[Roadmap]]", when a note is open. */ note?: string }): string {
  let filled = "";
  let at = 0;
  for (const { start, end, name } of blanksIn(text)) {
    const line = text.slice(text.lastIndexOf("\n", start) + 1, start);
    const linked = line.lastIndexOf("[[") > line.lastIndexOf("]]");
    filled += text.slice(at, start) + (valueOf(name, known.today, known.note, linked) ?? text.slice(start, end));
    at = end;
  }
  return filled + text.slice(at);
}

/** The next {{blank}} at or after `from`, going round to the start. Null when there is none. */
export function nextBlank(text: string, from = 0): Blank | null {
  const blanks = blanksIn(text);
  return blanks.find((b) => b.start >= from) ?? blanks[0] ?? null;
}
