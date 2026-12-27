/**
 * Which notes a question is about, for reading them all. A search only has to
 * put good matches first. Here every note that is chosen gets read and paid
 * for, so each one needs a reason, and sharing a common word isn't one. What
 * shares less with the question is still listed, for the person to add.
 */

import { filterNotes, fold } from "./filters";
import type { Filters, RelevantNote } from "./protocol";
import { rows, type Db } from "./schema";
import { FILLER, plainSearch, SYMBOL, UNSPACED, WORD } from "./search";
import { MONTHS, numberOf, readWhen, settle, WEEKDAYS, type Span } from "./when";

/** How close a note's best section is to the question, in steps above the usual closeness in this vault. */
export interface Closeness {
  steps: Map<number, number>;
  best: number;
}

// words about the asking rather than the subject
const ASKING = new Set(
  `a about across affect affected affects after again against ago all already also always am among an analyse analysis analyze and any anything anywhere are
  abt around as asap at back be because been before behind being best better between beyond both but by came can change changed changes choose chose chosen come coming compare complete could day days
  decide decided decides deciding describe detail detailed details did differ difference differences different discuss do does doing done during each else
  entire ever every everyone everything evolve evolved explain explained feel feeling feelings felt find first for from full further gave get gets getting give go goes going
  gone good got had happen happened happening happens has have he hello help helped helps her here hey hi highlight highlights him his how hows i if insight insights important in instead into is it its just keep kept
  kind know knew last lately learn learned learnt let like liked list little look looked looking lot made main make makes many may me mean means meet mention
  mentioned mentions met might mine month months more most much must my myself need never next no nor not nothing now of off often on once one only open
  opinion opinions or other others our ours out over overview own part pattern patterns pick picked please pls plz point progress quote rather read reading really recap recent recently regarding relate
  related review reviewed said same saw say saying says see seen shall she should show since so some someone something sometimes start started status still such
  summarise summarize summary tagged take takeaway takeaways taken talk talked tell than thanks that the their them theme themes themselves then there these they thing things think thinking this
  those though thought thoughts through thx time timeline times tldr to today together told too took toward towards trend trends tried try trying u under understand until up update updates us use used
  using vault versus very view views vs want wanted was way ways we week weeks well went were what whatever whats when where wheres whether which while who whole
  whom whose why will with within without would write writing written wrote year years yesterday yet you your yours`.split(/\s+/),
);
/**
 * They say what to look for in the notes, but hardly which notes: "is the boat
 * worth it", "what triggered my migraines". So they don't narrow anything
 * down, unless the notes have nothing else from the question.
 */
const SOFT = new Set(
  `able action actions actual actually advantage advantages advice ahead aim aims answer answers anymore approach approaches arent argument arguments arrive ask asked aspect aspects attitude attitudes avoid
  avoided background bad badly basis begin beginning begins began begun behave believe benefit benefits big bigger biggest bit bother brief bring brings bullet bullets cant care case catch cause caused causes chance chances check checking
  choice choices clear clearly close common complete conclude conclusion conclusions concern concerned concerns confident confuse confused confusing connect connected connection connections cons consequence consequences consider
  consistent context continue core correct correctly couldnt count cover current currently danger dangers deal deep deeper despite deserve develop developed develops didnt difficult dig disadvantage disadvantages dive doesnt dont dots
  downside downsides draw drawback drawbacks drive drives earlier early easier easy effect effective effects effort eight emerge end ended ending ends enough evaluate eventually evidence exact exactly example examples expect
  expectation expectations expected experience experiences explore face faced fact factor factors facts far fault figure fill final finally finding findings fine five fix fixed flag flags focus follow forget forgot forgotten four
  frequent frequently frustrated frustrates frustrating further future gap gaps gather general gist grateful great grow growing grown grew handle handled handling happier happy hard hardest hate hated heard help helpful hint hints
  history honest honestly hope hopes huge idea ideas im impact implication implications impression impressions improve improved improvement improvements improving include increase indicate influence info information initially interesting
  investigate involve involved involves isnt issue issues ive journey key large lead leads led lesson lessons level life likely link linked links long longer love loved low main major manage managed matter matters meaning
  mind miss missed missing mistake mistakes motivated motivation moving names nature necessary negative new news nice nine normal notice noticed number numbers obstacle obstacles obvious occur occurred ok okay old open option
  options original originally outcome outline outcomes overall particular past pattern perspective perspectives piece pieces plan planned planning plans play played plays positive possible predict prevent previously problem problems pros
  proud prove purpose put question questions quick quickly quote quotes raise raised rate ready real realise realised realize realized reason reasons recommend recommendation recommendations recommended reflect regret regrets
  regretted relationship relevant remaining remember remind report resolve resolved result results reveal reveals revisit right risk risks risky role root rough rule sad satisfied search seem seemed seems sense serious
  seven share shift shifted shifting short shouldnt significant signs similar simple six slow slowly small solution solutions solve solved soon sort special specific spend spending spent spot stand stands stay step steps stick
  stop stopped stops story strange strength strengths strong struggle struggled struggles struggling stuck succeed success successful suggest suggested suggestion suggestions suggests sum support sure surprise surprised
  surprises surprising suspect tackle ten tend tends theory three tomorrow top topic topics touch track trigger triggered triggers true truth turn turned turning two typical unclear uncover unhappy unresolved unusual upset upside
  upsides useful usual usually value wasnt weak weakness weaknesses wins wise wish wonder wondering word words worked works worried worries worry worrying worse worst worth wouldnt wrong zero`.split(/\s+/),
);
/** Never a subject, also not at the end of "what do I think about". */
const VAGUE = new Set(["this", "that", "them", "these", "those", "other", "others", "anything", "everything", "something", "nothing", "things", "someone", "everyone", "myself", "yourself", "themselves", "days", "time", "times", "today"]);
/** With a capital they are somebody or something: Will, May, Go, the US. */
const ALSO_NAMES = new Set(["will", "may", "go", "us"]);
/** They leave what stands before and after them side by side: "coffee, or the stress". */
const JOINS = new Set(["and", "or", "nor", "vs", "versus", ",", "&"]);
const BESIDE = new Set(["a", "an", "the", "my", "our", "their", "his", "her", "both", "either", "also", "of"]);
/** What people call one note, and several. */
const ONE = new Set(["entry", "note", "page", "file", "post"]);
const SEVERAL = new Set(["entries", "notes", "pages", "files", "posts", "folder"]);
const JOURNAL = new Set(["journal", "journals", "diary", "diaries"]);
const JOURNAL_FOLDER = /journal|diary|diaries|daily|dagbo|tagebuch|diario/;
/** Say whose note or which one, when they stand before a word like "entry". */
const OWN = new Set(["personal", "private", "own", "old", "last", "latest", "newest", "recent", "new", "first", "oldest", "earliest"]);
const NEWEST = new Set(["last", "latest", "newest", "recent"]);
const OLDEST = new Set(["first", "oldest", "earliest"]);
/** What kind of note it is, so "my weekly note" isn't about one with the name "Weekly". */
const KINDS = new Set(["daily", "weekly", "monthly", "yearly", "meeting", "project"]);
/** They often have a note each: "the last meeting with Acme". */
const OCCASION = new Set(["meeting", "call", "session", "visit", "workshop", "interview", "standup", "lecture"]);
/** For one of those. More than one, because a diary can mention it as well. */
const LAST_FEW = 3;
const IN = new Set(["in", "from", "under", "inside", "of"]);

/** A word that is in a title, or in this many sections, is what the note is about. */
const OFTEN = 3;
/** Only if it doesn't say that about too many of them: this share of the vault, or this number. */
const FEW = 0.1;
const A_FEW = 10;
const TOO_MANY = 1 / 3;
/** Of three words or more, a note needs this much of what they weigh. */
const MOST_OF_IT = 0.6;
/** Steps above the usual closeness: enough by itself, and enough next to a word. */
const CLOSE = 3;
const CLOSE_WITH_WORD = 1.5;
const MOST_WORDS = 24;
/** "The entry about Mira" could be any of more than this. */
const COULD_BE = 10;
const RECENT = 10;

interface Note {
  id: number;
  path: string;
  title: string;
  date: string;
  /** The words of its title. */
  name: string;
}

/** Words that stand together, like "water pressure". */
export interface Topic {
  words: string[];
  /** Written like a name. */
  name: boolean;
  /** Says little about which notes. */
  soft?: boolean;
  /** The same for topics that are listed side by side. */
  group: number;
}

export interface Asked {
  topics: Topic[];
  /** The last one stands after a word like "about", so it is what the notes have to be about. */
  subject: boolean;
  /** None of them says much about which notes. */
  soft: boolean;
  /** Asks about one note rather than a subject. */
  one: boolean;
  /** Only its journal, or only this folder. */
  journal: boolean;
  folder: string | null;
  /** Only this many, the newest, or else the oldest. 0 for no such limit. */
  limit: number;
  oldest: boolean;
  /** Only from then. */
  spans: Span[];
}

const split = (text: string) => fold(text).match(WORD) ?? [];
const plain = (text: string) => split(text).join(" ");
const isWord = (token: string) => /[\p{L}\p{N}]/u.test(token);

/** How long the answer should be: "in 200 words", "in five bullet points", "in one page". */
const LENGTH = (() => {
  const some = "(?:\\d[\\d.,]*|an?|one|two|three|four|five|six|seven|eight|nine|ten|a few|a couple of|a single)";
  const limit = "(?:about |around |roughly |under |at most |less than |no more than |up to |max(?:imum)? )?";
  return new RegExp(`\\b(?:in|with|using|as) ${limit}(?:${some} (?:short |brief |simple )?(?:word|character|sentence|paragraph|line|point|page)s?|(?:${some} )?(?:short |brief )?bullet(?: ?point)?s?)\\b`, "g");
})();
/** And what it should be: "write a blog post about", "make a table of", "into an outline", "in order". */
const FORM =
  /\b(?:write|draft|make|create|prepare|compose|generate|produce) (?:me |us )?an? (?:[a-z-]+ ){1,3}?(?=(?:about|on|of|for|from|with) )|\binto an? [a-z]+(?: [a-z]+)?(?=\s*(?:[.?!,;]|$))|\bin (?:chronological |alphabetical |the right )?order\b|\b(?:walk|talk|run|guide) me through\b/g;
/** "what's" is "what is" and "didn't" is "did not", or the leftovers would be searched for. */
const inFull = (text: string) =>
  text
    .replace(LENGTH, " , ")
    .replace(FORM, " , ")
    .replace(/’/g, "'")
    .replace(/\bcan't\b/g, "can not")
    .replace(/\bwon't\b/g, "will not")
    .replace(/n't(?![\p{L}\p{N}])/gu, " not")
    .replace(/'(?:s|re|ve|ll|d|m)(?![\p{L}\p{N}])/gu, "")
    .replace(/(?<![\p{L}\p{N}])(?:qu|[cdjlmnst])'(?=\p{L})/gu, "") // l'été
    .replace(/\bwork(?:ed|ing)? on(?=\s*(?:[.?!,;]|$|(?:in|during|last|this|since|between|from|on|over|yesterday|today)\b))/g, "")
    // "how does the mooring work" and "how has the app grown" are about the mooring and the app
    .replace(/\b((?:how|why|when|what (?:role|part)) (?:do|does|did|has|have|would|can|could|should|will) [^.?!;,]+?) (?:work|play|develop(?:ed)?|shift(?:ed)?|grow|grown|improved?)(?=\s*(?:[.?!,;]|$|(?:and|with|in|on|for|over|since) ))/g, "$1")
    .replace(/\bworth (?=it\b|the\b|[a-z]+ing\b)/g, "");

/** Words with a capital where no sentence starts. Nothing, when most of the question is written like that. */
function namesIn(question: string): Set<string> {
  const inside = [...question.matchAll(/(?<=[^\s.!?:]["'”’)\]]*\s+["'“‘([]*)[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)].map((m) => m[0]);
  const large = inside.filter((w) => /^\p{Lu}/u.test(w)).map(fold);
  const other = [...MONTHS, ...WEEKDAYS];
  return new Set(large.length > 2 && large.length > inside.length * 0.6 ? [] : large.filter((w) => ALSO_NAMES.has(w) || (!ASKING.has(w) && !other.includes(w))));
}

export function understand(question: string, folders: Iterable<string>, now = new Date()): Asked {
  const names = namesIn(question);
  const { text, spans } = readWhen(inFull(fold(question)), now);
  const tokens = text.match(new RegExp(`${WORD.source}|[,;:.!?&()"“”]`, "gu")) ?? [];
  const all = tokens.filter(isWord);
  const kind = (w?: string) => w !== undefined && (ONE.has(w) || SEVERAL.has(w));
  const skip = new Set<number>();
  const drop = (from: number, length = 1) => Array.from({ length }, (_, i) => skip.add(from + i));

  // ---- which notes: a folder, the journal, the newest ones
  let folder: string | null = null;
  const isPlace = (words: string[], at: number) => {
    const end = at + words.length;
    const before = all.slice(Math.max(0, at - 3), at).filter((w) => !BESIDE.has(w) || IN.has(w));
    return kind(all[end]) || (words.length > 1 && kind(words.at(-1))) || (IN.has(before.at(-1)!) && kind(before.at(-2)));
  };
  const known = [...new Set(folders)].map((f) => split(f)).filter((f) => f.length && !(f.length === 1 && kind(f[0])));
  for (const words of known.sort((a, b) => b.length - a.length)) {
    if (folder !== null || (words.length === 1 && JOURNAL.has(words[0]))) continue;
    const at = all.findIndex((_, i) => words.every((w, n) => all[i + n] === w) && isPlace(words, i));
    if (at < 0) continue;
    folder = words.join(" ");
    drop(at, words.length);
  }
  // "my diary app" is about an app
  const places = tokens.flatMap((t, i) => (isWord(t) ? [i] : []));
  const next = (i: number) => tokens[places[i] + 1];
  const compound = (i: number) => next(i) !== undefined && isWord(next(i)) && !ASKING.has(next(i)) && !kind(next(i)) && !names.has(next(i)) && !/^\d/.test(next(i));
  const isJournal = (i: number) => !skip.has(i) && ((JOURNAL.has(all[i]) && !compound(i)) || (all[i] === "daily" && kind(all[i + 1])));
  const journal = all.some((_, i) => isJournal(i));
  all.forEach((_, i) => isJournal(i) && drop(i));
  const isNote = (i: number) => kind(all[i]) || skip.has(i);
  let limit = 0;
  let oldest = false;
  for (let i = all.length - 1; i >= 0; i--) {
    if (kind(all[i])) drop(i);
    const [isNew, isOld] = [NEWEST.has(all[i]), OLDEST.has(all[i])];
    const after = all.slice(i + 1, i + 4);
    // "the last meeting", "the last 3 meetings with Acme"
    const several = isNew && numberOf(after[0]) > 0 && after.slice(1).some((w) => OCCASION.has(w.replace(/s$/, "")));
    if (several) limit = numberOf(after[0]);
    else if (isNew && after.some((w) => OCCASION.has(w))) limit = LAST_FEW;
    if (!isNote(i + 1)) continue;
    const some = NEWEST.has(all[i - 1]) || OLDEST.has(all[i - 1]) ? numberOf(all[i]) || 0 : 0;
    if (some) drop(i);
    if (some) limit = some;
    if (OWN.has(all[i])) drop(i);
    if (!isNew && !isOld) continue;
    oldest = isOld;
    limit ||= after.some((w) => ONE.has(w)) ? 1 : after.some((w) => SEVERAL.has(w)) ? RECENT : 0;
  }

  // ---- what about
  const topics: Topic[] = [];
  let open: Topic | null = null;
  let group = 0;
  let joined = false; // by a comma or an "and" since the last topic
  let at = 0;
  for (const token of tokens) {
    const word = isWord(token);
    const left = word && skip.has(at++);
    if (!word || left || (ASKING.has(token) && !names.has(token))) {
      open = null;
      if (JOINS.has(token)) joined = true;
      else if (!BESIDE.has(token)) [group, joined] = [group + 1, false];
      continue;
    }
    if (/^\d{1,3}$/.test(token) && !open) continue; // "10 ideas", but not "chapter 10"
    const name = names.has(token);
    if (!open || open.name !== name) {
      if (!joined && topics.length && !open) group++;
      topics.push((open = { words: [], name, group: open && open.name !== name ? ++group : group }));
      joined = false;
    }
    open.words.push(token);
  }
  let room = MOST_WORDS;
  const had = new Set<string>();
  const kept = topics.flatMap((t) => {
    const words = [...new Set(t.words)].slice(0, room);
    const same = words.join(" ");
    if (!same || had.has(same)) return [];
    had.add(same);
    room -= words.length;
    return [{ ...t, words }];
  });
  // "what do I think about writing?"
  if (!kept.length && !skip.size && !spans.length) {
    const last = text.match(/\b(?:about|on|of) (?:my )?(\p{L}{4,})\s*[?.!]*\s*$/u)?.[1];
    if (last && !VAGUE.has(last)) kept.push({ words: [last], name: false, group: 0 });
    // "9/11", "24/7" or "the 747", if there is nothing else
    const numbers = kept.length ? [] : (text.match(/(?<![\p{L}\p{N}])(?:\d+(?:[/:.-]\d+)+|\d{3})(?![\p{L}\p{N}])/gu) ?? []);
    for (const n of numbers.slice(0, A_FEW)) kept.push({ words: [plain(n)], name: false, group: 0 });
  }
  const letters = kept.filter((t) => t.words.length > 1 || !/^[a-z]$/.test(t.words[0]));
  const about = (letters.length ? letters : kept).map((t) => ({ ...t, soft: !t.name && t.words.every((w) => SOFT.has(w)) }));
  const last = about.at(-1)?.words[0];
  const subject = !!last && new RegExp(`\\b(?:about|on|of|for|with|mentions?) (?:(?:the|my|our|an?) )?${last}(?![\\p{L}\\p{N}])`, "u").test(text);
  return { topics: about, subject, soft: about.every((t) => t.soft), one: all.some((w) => ONE.has(w)), journal, folder, limit, oldest, spans };
}

/** What one topic finds. */
interface Found {
  /** The notes that are about all of it. */
  all: Set<number>;
  /** A word of it is in no note at all, so what is found may be about something else. */
  unsure: boolean;
  /** The notes that share something with it, by how much. */
  some: Map<number, number>;
  /** The notes that have it in their name, or again and again. */
  strong: Set<number>;
  /** The notes with exactly this name. */
  called: Set<number>;
  name: boolean;
  soft: boolean;
  group: number;
}

/** Likely notes first, then the ones that may be worth a look. Best first within both. */
export function findRelevant(db: Db, question: string, filters: Filters | undefined, close: Closeness | null, now = new Date()): RelevantNote[] {
  const where = filterNotes(db, filters);
  const notes = rows<[number, string, string, string]>(db, `select n.id, n.path, n.title, n.date from note n ${where.sql && "where " + where.sql}`, where.bind).map(
    ([id, path, title, date]): Note => ({ id, path, title, date, name: plain(title) }),
  );
  if (!notes.length) return [];
  const parts = (n: Note) => n.path.split("/").slice(0, -1).map(plain);
  const tagged = tagsAsked(db, question);
  const { hits, rest: unnamed } = namedIn(tagged.rest, notes);
  const inside = pathAsked(unnamed, notes);
  const rest = inside.rest;
  const asked = understand(rest, notes.flatMap(parts), now);
  // "since 2025-03-15" isn't about the note with that name
  const isWhen = (n: Note) => asked.spans.length > 0 && isDate(n.title, now) && !(asked.one && asked.spans.some((s) => s.words?.join(" ") === n.name));
  const named = hits.flatMap(({ n, isQuoted, isBeside }) => (isQuoted || isBeside || !isWhen(n) ? [n] : []));

  // ---- which notes it can be about at all
  const folder = inside.notes ?? placeAsked(db, notes, asked, parts);
  const place = folder && tagged.notes ? new Set([...folder].filter((id) => tagged.notes!.has(id))) : (folder ?? tagged.notes);
  const { then, titled, mentioned } = whenAsked(notes, asked, now);
  const could = notes.filter((n) => (!place || place.has(n.id)) && (!then || then.has(n.id)));
  const can = new Set(could.map((n) => n.id));
  const topics = [...asked.topics, ...mentioned];
  if (asked.journal && !place) topics.push({ words: ["journal"], name: false, group: -1 });

  const score = new Map<number, number>();
  const likely = new Set<number>(named.map((n) => n.id)); // its name says more than where it is or when it was
  const add = (id: number, points: number) => score.set(id, (score.get(id) ?? 0) + points);
  for (const n of named) add(n.id, 10);
  if (asked.one && named.length) return answer(notes, likely, score);

  // ---- what it is about
  const special = SYMBOL.test(rest) || UNSPACED.test(rest);
  const symbols = special ? withSymbols(db, rest, where) : new Map<number, number>();
  const found = topics.map((t) => findTopic(db, t, notes));
  const chosen = choose(found, notes.length);
  const weight = (f: Found) => weigh(f.all.size, notes.length);
  const whole = found.reduce((sum, f) => sum + weight(f), 0) || 1;
  for (const f of found) for (const [id, share] of f.some) add(id, ((f.all.has(id) ? 1 : share / 3) * weight(f)) / whole + (f.strong.has(id) ? 0.4 : 0));
  for (const { id } of notes) {
    const steps = close?.steps.get(id) ?? 0;
    const symbol = symbols.get(id) ?? 0;
    const near = steps >= CLOSE && steps >= close!.best / 2;
    const both = steps >= CLOSE_WITH_WORD && found.some((f) => f.all.has(id));
    if (symbol) add(id, symbol);
    if (steps >= CLOSE_WITH_WORD + 0.5 || score.has(id)) add(id, Math.max(0, steps) / 6);
    if (can.has(id) && (chosen.has(id) || near || both || symbol >= 0.5)) likely.add(id);
  }

  // "my journal in March" is all of that, but "a journal entry" could be any of them
  // and in "the recurring topics in my diary", a word that no note there has isn't what it is about
  const nowhere = (asked.soft || (!!folder && !asked.subject)) && !found.some((f) => f.group >= 0 && [...f.all].some((id) => can.has(id)));
  const all = (!topics.length || nowhere) && !named.length && !special && (place || then || asked.limit);
  if (all) for (const n of could) add(n.id, 1);
  if (all && (!asked.one || asked.limit || could.length === 1)) for (const n of could) likely.add(n.id);
  // "trips in 2023", when no note from then has the word "trip": the ones named after that year, or all if they are few.
  // But for "the Rome trip in May", with notes about it from April, the others from May are something else
  if (!all && !likely.size && (place || then)) {
    const after = could.filter((n) => titled.has(n.id));
    const elsewhere = !place && [...chosen].some((id) => !can.has(id));
    for (const n of could) add(n.id, titled.has(n.id) ? 0.5 : 0.1);
    for (const n of after.length ? after : elsewhere ? [] : could) if ((after.length || could.length) <= A_FEW) likely.add(n.id);
  }
  if (place || then) for (const id of score.keys()) if (can.has(id)) add(id, 0.5);
  if (asked.limit) {
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const past = notes.filter((n) => likely.has(n.id) && n.date <= today).sort((a, b) => (asked.oldest ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)) || a.path.localeCompare(b.path));
    likely.clear();
    for (const n of past.slice(0, asked.limit)) likely.add(n.id);
  } else if (asked.one && !asked.spans.some((s) => s.from === s.to) && likely.size > COULD_BE) likely.clear();
  return answer(notes, likely, score);
}

function answer(notes: Note[], likely: ReadonlySet<number>, score: ReadonlyMap<number, number>): RelevantNote[] {
  const best = (a: Note, b: Note) => score.get(b.id)! - score.get(a.id)! || b.date.localeCompare(a.date) || a.path.localeCompare(b.path);
  const list = notes.filter((n) => score.has(n.id)).sort(best);
  return [true, false].flatMap((is) => list.filter((n) => likely.has(n.id) === is).map((n) => ({ path: n.path, likely: is })));
}

const weigh = (size: number, of: number) => Math.log(1 + of / Math.max(size, 0.5));
const fewOf = (notes: number) => Math.max(A_FEW, notes * FEW);

/** The notes with all of one topic, or with most of it when no note has it all. */
function findTopic(db: Db, topic: Topic, notes: Note[]): Found {
  const ids = new Set(notes.map((n) => n.id));
  const few = fewOf(notes.length);
  // "the school report" is something, if there is a note with that name, but "my boiler worries" are about the boiler
  const firm = topic.name ? topic.words : topic.words.filter((w) => !SOFT.has(w));
  const isTerm = !firm.length || firm.length === topic.words.length || notesWith(db, topic.words.join(" "), ids).named.length > 0;
  const words = (isTerm ? topic.words : firm).map((word) => {
    const { has, strong, folder } = notesWith(db, word, ids);
    const number = /^\p{N}+$/u.test(word); // it would match the date in a name
    // a folder of its own says what its notes are about, but "Journal" with half the vault in it doesn't
    if (folder.size <= few) for (const id of folder) has.add(id), strong.add(id);
    const listed = folder.size <= notes.length * TOO_MANY ? new Set([...has, ...folder]) : has;
    return { has, listed, strong: number || strong.size > few ? new Set<number>() : strong, weight: weigh(has.size, notes.length) };
  });
  const present = words.filter((w) => w.has.size);
  const total = words.reduce((sum, w) => sum + w.weight, 0);
  const some = new Map<number, number>();
  for (const w of words) for (const id of w.listed) some.set(id, (some.get(id) ?? 0) + w.weight / total);
  const weighs = (id: number) => present.reduce((sum, w) => sum + (w.has.has(id) ? w.weight : 0), 0);
  const holds = (id: number) => {
    const held = present.filter((w) => w.has.has(id)).length;
    return held === present.length || (held > 1 && weighs(id) >= MOST_OF_IT * total);
  };
  const shared = [...some.keys()];
  let all = new Set(present.length ? shared.filter(holds) : []);
  if (!all.size && present.length) {
    // the word that is in few notes says more than the one that is in many
    const most = shared.reduce((max, id) => Math.max(max, weighs(id)), 0);
    all = new Set(shared.filter((id) => weighs(id) >= most * MOST_OF_IT));
  }
  // "remote work" isn't about everything in a folder "Work", nor "docker 21" about other chapters 21
  const strong = new Set(present.flatMap((w) => [...w.strong].filter((id) => words.length === 1 || all.has(id))));
  const name = topic.words.join(" ");
  const called = new Set(notes.flatMap((n) => (n.name === name ? [n.id] : [])));
  return { name: topic.name, soft: !!topic.soft, group: topic.group, unsure: present.length < words.length, all, some, strong, called };
}

/**
 * What to tick. Topics side by side are alternatives, so any will do. Topics
 * with something between them belong together: "what did Mira say about the
 * boat" is about the notes with both, and never about somebody else's boat.
 * Without such notes, the name counts, or else every topic that isn't in half
 * the vault anyway. The subject mostly comes last. When it has a word that no
 * note has, what is found is only ticked when it is little.
 */
function choose(all: Found[], of: number): Set<number> {
  const firm = all.filter((f) => !f.soft);
  const found = firm.some((f) => f.all.size) ? firm : all;
  const groups = [...new Set(found.map((f) => f.group))].map((g) => found.filter((f) => f.group === g));
  const inAny = (fs: Found[]) => new Set(fs.flatMap((f) => [...f.all]));
  const known = found.filter((f) => f.all.size);
  const names = known.filter((f) => f.name);
  const isRight = (id: number) => !names.length || names.some((f) => f.all.has(id));
  const strong = found.flatMap((f) => [...f.strong]);
  const times = new Map<number, number>();
  for (const ids of groups.map(inAny)) for (const id of ids) times.set(id, (times.get(id) ?? 0) + 1);
  const together = [...times].filter(([, n]) => n > 1).map(([id]) => id);
  if (together.length) {
    const right = together.filter(isRight);
    const more = new Set(strong).size <= A_FEW ? strong : found.flatMap((f) => [...f.called]);
    return new Set([...(right.length ? right : together), ...more.filter(isRight)]);
  }

  const sure = names.filter((f) => !f.unsure);
  if (sure.length) return new Set([...inAny(sure), ...strong]);
  const telling = known.filter((f) => f.all.size <= of * TOO_MANY);
  const ids = inAny(telling.length ? telling : known);
  const unsure = groups.filter((g) => g[0].group >= 0).at(-1)?.every((f) => f.unsure);
  return new Set([...(unsure && ids.size > A_FEW ? [] : ids), ...strong]);
}

/** The notes of the journal or folder that was asked for, or null when none was or there is no such place. */
function placeAsked(db: Db, notes: Note[], asked: Asked, parts: (n: Note) => string[]): Set<number> | null {
  if (!asked.journal && !asked.folder) return null;
  const inside = notes.filter((n) => parts(n).some((p) => (asked.journal && JOURNAL_FOLDER.test(p)) || p === asked.folder)).map((n) => n.id);
  const tagged = asked.journal ? rows<[number]>(db, "select distinct note from tag where tag in ('journal', 'diary', 'daily')").map(([id]) => id) : [];
  const ids = new Set([...inside, ...tagged]);
  return ids.size ? ids : null;
}

/** The notes from the days that were asked for. Without any, the date is only something a note can mention. */
function whenAsked(notes: Note[], { spans }: Asked, now: Date): { then: Set<number> | null; titled: Set<number>; mentioned: Topic[] } {
  const titled = new Set<number>(); // says so in its name
  if (!spans.length) return { then: null, titled, mentioned: [] };
  const dates = new Set(notes.map((n) => n.date));
  const named = spans.some((s) => s.words) ? notes.map((n) => [` ${plain(n.path.replace(/\.md$/i, ""))} `, ` ${n.name} `]) : [];
  const then = new Set<number>();
  for (const span of new Map(spans.map((s) => [`${s.from} ${s.to}`, s])).values()) {
    const { from, to, words = [] } = settle(span, dates, now);
    const name = ` ${words.join(" ")} `;
    const turned = ` ${[...words].reverse().join(" ")} `; // the folders "2025/March"
    const isWord = name === " may " || name === " march "; // "Things I may want", "The long march"
    notes.forEach((n, i) => {
      const says = (text: string) => text.includes(name) || (words.length === 2 && text.includes(turned));
      const inPath = words.length > 0 && says(named[i][0]) && (!isWord || isDate(n.title, now));
      if (inPath && says(named[i][1])) titled.add(n.id);
      if (inPath || (n.date >= from && n.date <= to)) then.add(n.id);
    });
  }
  // side by side, or "18 October" would find the 18th of every month
  const mentioned = then.size ? [] : spans.flatMap((s) => (s.words ? [{ words: [s.words.join(" ")], name: false, group: -1 }] : []));
  return { then: mentioned.length ? null : then, titled, mentioned };
}

/** A name that is nothing but a day, a month or the like. */
function isDate(title: string, now: Date): boolean {
  const { text, spans } = readWhen(fold(title), now);
  return spans.length > 0 && !split(text).length;
}

/** The notes with a tag that is asked for, and the question without it. */
function tagsAsked(db: Db, question: string): { notes: Set<number> | null; rest: string } {
  const notes = new Set<number>();
  const TAG = "[\\p{L}\\p{N}][\\p{L}\\p{N}/_-]*";
  const before = "\\b(?:tagged (?:with |as )?|(?:with|have|has) (?:the )?tags? )";
  const rest = question.replace(new RegExp(`(?:${before})?#(${TAG})|${before}["'“‘]?(${TAG})["'”’]?`, "giu"), (all, a?: string, b?: string) => {
    const tag = fold(a ?? b!);
    const ids = rows<[number]>(db, "select note from tag where tag = ? or (tag > ? and tag < ?)", [tag, `${tag}/`, `${tag}0`]); // "0" comes right after "/"
    for (const [id] of ids) notes.add(id);
    return ids.length ? " ; " : all;
  });
  return { notes: notes.size ? notes : null, rest };
}

/** The notes in a folder that is written as a path, "Kids/Leo", and the question without it. */
function pathAsked(question: string, notes: Note[]): { notes: Set<number> | null; rest: string } {
  if (!question.includes("/")) return { notes: null, rest: question };
  const folders = new Set<string>();
  for (const { path } of notes) for (let at = path.indexOf("/", path.indexOf("/") + 1); at > 0; at = path.indexOf("/", at + 1)) folders.add(path.slice(0, at));
  const low = fold(question);
  for (const folder of [...folders].filter((f) => low.includes(fold(f))).sort((a, b) => b.length - a.length)) {
    const rest = question.replace(new RegExp(`(?<![\\p{L}\\p{N}])${folder.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&")}(?![\\p{L}\\p{N}])/?`, "iu"), " ; ");
    if (rest !== question) return { notes: new Set(notes.flatMap((n) => (n.path.startsWith(`${folder}/`) ? [n.id] : []))), rest };
  }
  return { notes: null, rest: question };
}

interface Hit {
  n: Note;
  name: string;
  words: string[];
  /** In quotation marks or as a link, so it can't be anything but the name of a note. */
  isQuoted: boolean;
  /** Right before or after the word "note". */
  isBeside: boolean;
}

/** Notes whose whole name is in the question, and the question without the ones that can only be a name. */
function namedIn(question: string, notes: Note[]): { hits: Hit[]; rest: string } {
  const spaced = (s: string) => ` ${plain(s)} `;
  const text = spaced(question);
  const quoted = [...question.matchAll(/\[\[([^[\]|#]{1,300})[^[\]]{0,300}\]\]|["“]([^"“”]{1,300})["”]|(?<![\p{L}\p{N}])['‘]([^'‘’]{1,300})['’](?![\p{L}\p{N}])/gu)].map((m) => ({ all: m[0], name: spaced(m[1] ?? m[2] ?? m[3]) }));
  // "my note Boiler" and "the Boiler note", but not "the note about Mira" or "the last note"
  const isNext = (name: string) => new RegExp(` (?:entry|note|page|file)(?: called| named| titled)?${name}|${name}(?:note|page|file) `).test(text);
  const isKind = (word: string) => OWN.has(word) || JOURNAL.has(word) || KINDS.has(word) || FILLER.has(word);
  const hits = notes.flatMap((n): Hit[] => {
    const name = ` ${n.name} `;
    const words = n.name.split(" ");
    const isQuoted = quoted.some((q) => q.name === name);
    if (!n.name || !text.includes(name)) return [];
    const isBeside = isNext(name) && !(words.length === 1 && isKind(n.name));
    return isQuoted || isBeside || (words.length > 1 && words.some((w) => !FILLER.has(w))) ? [{ n, name, words, isQuoted, isBeside }] : [];
  });
  // "Harbor decisions" isn't also about a note called "The Harbor" inside a longer name
  const named = hits.filter((h) => !hits.some((o) => o.name.length > h.name.length && o.name.includes(h.name)));
  let rest = question;
  for (const { words, name, isQuoted } of named) {
    if (isQuoted) for (const q of quoted) if (q.name === name) rest = rest.replace(q.all, " ; ");
    // a short one is often the subject as well: "the harbour app"
    if (!isQuoted && words.length > 3) rest = rest.replace(new RegExp(words.join("[^\\p{L}\\p{N}]+"), "iu"), " ; ");
  }
  return { hits: named, rest };
}

/** Which notes have a word, which are about it, and which are only in a folder with it in its name. Word forms count too. */
function notesWith(db: Db, word: string, of: ReadonlySet<number>) {
  const look = (columns: string) =>
    rows<[number, number]>(db, "select c.note, count(*) from fts join section c on c.id = fts.rowid where fts match ? group by c.note", [`{${columns}} : "${word}"`]).filter(([id]) => of.has(id));
  const text = look("body");
  const names = look("title heading tags").map(([id]) => id);
  const has = new Set([...text.map(([id]) => id), ...names]);
  return {
    has,
    named: names,
    strong: new Set([...names, ...text.flatMap(([id, times]) => (times >= OFTEN ? [id] : []))]),
    folder: new Set(look("path").flatMap(([id]) => (has.has(id) ? [] : [id]))),
  };
}

/** For "C++" and for languages without spaces: how much of the best match each note has. */
function withSymbols(db: Db, question: string, where: ReturnType<typeof filterNotes>): Map<number, number> {
  const found = plainSearch(db, question, where, true);
  const best = Math.max(0, ...found.values());
  const notes = new Map<number, number>();
  if (!best) return notes;
  const owner = new Map(rows<[number, number]>(db, "select id, note from section where id in (select value from json_each(?))", [JSON.stringify([...found.keys()])]));
  for (const [section, score] of found) {
    const note = owner.get(section)!;
    notes.set(note, Math.max(notes.get(note) ?? 0, score / best));
  }
  return notes;
}
