/** The days and periods a question names, for limiting it to the notes from then. */

/** Both ends count. They start with "-" when no year was given: "-03-15". */
export interface Span {
  from: string;
  to: string;
  /** How it was written, for notes that only say so in their name. Missing for one made of two moments. */
  words?: string[];
}

export const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
export const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const START = "0000-01-01";
const END = "9999-12-31";

const YEAR = "(?:19|20)\\d\\d";
const MONTH = `(?:${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")}|sept)\\b\\.?`;
const NTH = "\\d{1,2}(?:st|nd|rd|th)?";
const DAY = [
  `${YEAR}[-/.]\\d\\d[-/.]\\d\\d`,
  `\\d{1,2}[-/.]\\d{1,2}[-/.]${YEAR}`,
  "\\d{1,2}/\\d{1,2}/\\d\\d(?!\\d)", // but "1.2.24" is a version
  `${NTH}(?: of)? ${MONTH}(?:,? ${YEAR})?`,
  `${MONTH} ${NTH}(?!\\d)(?:,? ${YEAR})?`,
].join("|");
const MONTH_OF = `${MONTH},?(?: of)? ${YEAR}|${YEAR}-\\d\\d(?!-?\\d)`;
/** Without a word like "in", a month or a year alone is more often something else: "may", "2000 euros". */
const MOMENT = `(?:${DAY}|${MONTH_OF}|${MONTH}|${YEAR})`;
/** Between things that are listed or compared: "March and April", "2025 compared to 2024". */
const SIDE = "(?:,|,? (?:and|or|vs\\.?|versus|with|than)|,? compared (?:to|with))(?: (?:in|from|my|our|the))* ";
const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const MANY = `\\d{1,3}|${NUMBERS.join("|")}`;
/** NaN when it isn't one. */
export const numberOf = (n = "") => NUMBERS.indexOf(n) + 1 || (/^\d{1,3}$/.test(n) ? +n : NaN);
const OWN_NOTES = "(?=(?:'s)? (?:journal|diary|daily|entry|entries|notes?|pages?)\\b)";

const two = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const wordsOf = (text: string) => text.match(/[\p{L}\p{N}]+/gu) ?? [];

/** "march 2025" is all of that month, and "15 march" one day in no particular year. */
function read(text: string): Span | null {
  const month = MONTHS.findIndex((m) => new RegExp(`\\b${m.slice(0, 3)}`).test(text)) + 1;
  const year = text.match(new RegExp(`\\b${YEAR}\\b`))?.[0] ?? "";
  const words = wordsOf(text);
  const whole = text.match(/^(\d{4})[-/.](\d\d)(?:[-/.](\d\d))?$/);
  const dotted = text.replace(/\/(\d\d)$/, "/20$1").match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  const span = (y: string, m: number, d?: number): Span | null => {
    if (m < 1 || m > 12 || (d !== undefined && (d < 1 || d > 31))) return null;
    return { from: `${y}-${two(m)}-${two(d ?? 1)}`, to: `${y}-${two(m)}-${two(d ?? 31)}`, words };
  };
  if (whole) return span(whole[1], +whole[2], whole[3] ? +whole[3] : undefined);
  // day first, unless only the other order is a real date
  if (dotted) return +dotted[2] > 12 ? span(dotted[3], +dotted[1], +dotted[2]) : span(dotted[3], +dotted[2], +dotted[1]);
  if (!month) return year ? { from: `${year}-01-01`, to: `${year}-12-31`, words } : null;
  const day = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b/)?.[1];
  return span(year, month, day ? +day : undefined);
}

/** Everything from the first to the last. A year that was only said once counts for both. */
function join(a: Span | null, b: Span | null): Span | null {
  if (!a || !b) return null;
  const [from, to] = [a.from, b.to];
  const year = (s: string) => s.slice(0, s.indexOf("-"));
  if (year(from) && !year(to)) return { from, to: `${to < from.slice(4) ? +year(from) + 1 : year(from)}${to}` };
  if (!year(from) && year(to)) return { from: `${from > to.slice(4) ? +year(to) - 1 : year(to)}${from}`, to };
  return { from, to };
}

/** Only from this day or month of it to that one. */
const within = (span: Span | null, from: string, to: string): Span | null => span && { from: span.from.slice(0, -from.length) + from, to: span.to.slice(0, -to.length) + to };
const since = (span: Span | null): Span | null => span && { from: span.from, to: END };
function opened({ from, to }: Span, word: string): Span {
  if (word === "since" || word === "after") return { from: word === "since" ? from : to, to: END };
  return { from: START, to: word === "before" ? from : to };
}

/** The question without what it says about time, which would match far too many names of notes. */
export function readWhen(question: string, now = new Date()): { text: string; spans: Span[] } {
  let text = question;
  const spans: Span[] = [];
  /** Any of them can stand after a word like "since", which leaves one end open. */
  const take = (pattern: string, make: (m: string[]) => Span | null | (Span | null)[]) => {
    text = text.replace(new RegExp(`(?:\\b(since|after|before|until|till|up to) )?${pattern}`, "gu"), (...m) => {
      const [all, open, ...groups] = m.slice(0, -2) as [string, ...(string | undefined)[]]; // without the offset and the whole text
      const made = [make([all, ...groups.filter((g) => g !== undefined)])].flat().filter((s) => s !== null);
      spans.push(...made.map((s) => (open ? opened(s, open) : s)));
      return made.length ? " , " : all;
    });
  };
  const ago = (days: number, months = 0) => iso(new Date(now.getFullYear(), now.getMonth() - months, now.getDate() - days));
  const y = now.getFullYear();
  const m = now.getMonth();

  // ---- a part of a month or a year
  take(`\\b(?:in |from |during |at )?(?:the )?(first|second|third|last) week of (${MONTH_OF}|${MONTH})(?!\\w)`, ([, nth, a]) => {
    const first = { first: 1, second: 8, third: 15, last: 25 }[nth]!;
    return within(read(a), `-${two(first)}`, nth === "last" ? "-31" : `-${two(first + 6)}`);
  });
  take(`\\b(?:in |from |during |at |around |towards? )?(?:the )?(start|beginning|early|middle|mid|end|late)(?: of |[ -])(?:the )?(${MONTH_OF}|${MONTH}|${YEAR})(?!\\w)`, ([, which, a]) => {
    const part = /^mid/.test(which) ? 1 : /^(end|late)/.test(which) ? 2 : 0;
    const span = read(a);
    if (span?.from.slice(-5) !== "01-01" || span.to.slice(-5) !== "12-31") return within(span, ["-01", "-08", "-20"][part], ["-12", "-23", "-31"][part]);
    return within(span, ["-01-01", "-04-01", "-10-01"][part], ["-04-30", "-09-30", "-12-31"][part]);
  });

  // ---- from one moment to another
  take(`\\b(?:from|between|since) (?:the )?(${MOMENT}) (?:to|until|till|through|up to|and) (now|today|yesterday)\\b`, ([, a, b]) => {
    const end = ago(b === "yesterday" ? 1 : 0);
    return join(read(a), { from: end, to: end });
  });
  take(`\\bbetween (?:the )?(${NTH}) and (?:the )?(${NTH})(?: of)? (${MONTH}(?:,? ${YEAR})?)(?!\\w)`, ([, a, b, rest]) => join(read(`${a} ${rest}`), read(`${b} ${rest}`)));
  take(`\\bbetween (${MONTH}) (${NTH}) and (${NTH})(?!\\w)(,? ${YEAR})?`, ([, name, a, b, rest = ""]) => join(read(`${a} ${name}${rest}`), read(`${b} ${name}${rest}`)));
  take(`\\bbetween (${MOMENT}) and (${MOMENT})(?!\\w)`, ([, a, b]) => join(read(a), read(b)));
  take(`(?:\\bfrom (?:the )?)?\\b(${NTH}) ?(?:to|until|till|through|-|–) ?(?:the )?(${NTH})(?: of)? (${MONTH}(?:,? ${YEAR})?)(?!\\w)`, ([, a, b, rest]) => join(read(`${a} ${rest}`), read(`${b} ${rest}`)));
  take(`(?:\\bfrom )?\\b(${MONTH}) (${NTH}) ?(?:to|until|till|through|-|–) ?(${NTH})(?!\\w)(,? ${YEAR})?`, ([, name, a, b, rest = ""]) => join(read(`${a} ${name}${rest}`), read(`${b} ${name}${rest}`)));
  take(`\\bfrom (${MOMENT}) (?:to|until|till|through) (${MOMENT})(?!\\w)`, ([, a, b]) => join(read(a), read(b)));
  take(`\\b(${DAY}|${MONTH_OF}|${YEAR}) ?(?:to|until|till|through|-|–) ?(${DAY}|${MONTH_OF}|${YEAR})(?!\\w)`, ([, a, b]) => join(read(a), read(b)));

  // ---- several that share a month, a year or the word before them
  const eachDay = (days: string, rest: string) => days.match(/\d+/g)!.map((day) => read(`${day} ${rest}`));
  const each = (text: string, pattern: string, rest = "") => text.match(new RegExp(pattern, "gu"))!.map((one) => read(one + rest));
  take(`\\b(?:on (?:the )?)?(${NTH}(?:${SIDE}${NTH})+)(?: of)? (${MONTH}(?:,? ${YEAR})?)(?!\\w)`, ([, days, rest]) => eachDay(days, rest));
  take(`\\b(?:on )?(${MONTH}) (${NTH}(?:${SIDE}${NTH})+)(?!\\w)(,? ${YEAR})?`, ([, name, days, rest = ""]) => eachDay(days, name + rest));
  take(`\\b(?:in |during |from |of )?(${MONTH}(?:${SIDE}${MONTH})+)(,? ${YEAR})(?!\\w)`, ([, names, rest]) => each(names, MONTH, rest));
  take(`\\b(?:in |during |from |of )?(${YEAR}(?:${SIDE}${YEAR})+)(?!\\w)`, ([, years]) => each(years, YEAR));
  const ANY = `(?:${MONTH_OF}|${MONTH}|${YEAR})`;
  take(`\\b(?:in|during|from|of|throughout) (${ANY}(?:${SIDE}${ANY})+)(?!\\w)`, ([, all]) => each(all, ANY));

  // ---- with one end open
  take(`\\b(?:since|starting|from) (?:the )?(${MOMENT}) (?:on|onwards?)\\b`, ([, a]) => since(read(a)));
  take(`\\bsince (?:the )?(${MOMENT})(?!\\w)`, ([, a]) => since(read(a)));
  take(`\\bafter (?:the )?(${MOMENT})(?!\\w)`, ([, a]) => {
    const span = read(a);
    return span && { from: span.to, to: END };
  });
  take(`\\b(?:before|until|till|up to) (?:the )?(${MOMENT})(?!\\w)`, ([, a]) => {
    const span = read(a);
    return span && { from: START, to: span.from };
  });

  // ---- counted from today
  take("\\b(?:the )?day before yesterday(?:'s)?\\b", () => ({ from: ago(2), to: ago(2) }));
  take(`\\b(today|yesterday)(?:'s)?\\b`, ([, day]) => ({ from: ago(day === "today" ? 0 : 1), to: ago(day === "today" ? 0 : 1) }));
  take(`\\b(?:about |around )?(${MANY}|an?|a few|a couple of) (day|week|month|year)s? ago\\b`, ([, n, unit]) => {
    const [least, most] = { a: [1, 1], an: [1, 1], "a few": [2, 5], "a couple of": [2, 3] }[n] ?? [numberOf(n), numberOf(n)];
    if (unit === "day") return { from: ago(most), to: ago(least) };
    if (unit === "week") return { from: ago(7 * most + 3), to: ago(7 * least - 3) };
    if (unit === "month") return { from: iso(new Date(y, m - most, 1)), to: iso(new Date(y, m - least + 1, 0)) };
    return { from: `${y - most}-01-01`, to: `${y - least}-12-31` };
  });
  take("\\b(?:(?:on |over |during )?(?:the )?(last|past|this)|(over the)) weekend\\b", ([, which]) => {
    const saturday = (now.getDay() + 1) % 7; // days since then
    const back = saturday < 2 && which === "last" ? saturday + 7 : saturday;
    return { from: ago(back), to: ago(back - 1) };
  });
  const weekday = ([, day]: string[]): Span => {
    const back = (now.getDay() - WEEKDAYS.indexOf(day) + 7) % 7 || 7;
    return { from: ago(back), to: ago(back) };
  };
  const DAYS = `(${WEEKDAYS.join("|")})(?:'s)?\\b`;
  take(`\\b(?:on|last|from|this) ${DAYS}`, weekday);
  take(`(?<!\\b(?:for|about|every|each|next|by|a|black|good) )\\b${DAYS}(?= (?:journal|diary|entry|entries|notes?)\\b|\\s*[?.!]*\\s*$)`, weekday);
  // but "the last two weeks of March" aren't counted from today
  take(`\\b(?:the )?(?:last|past|previous) (${MANY}|few|couple of) (day|week|month|year)s\\b(?! of)`, ([, n, unit]) => {
    const many = { few: 3, "couple of": 2 }[n] ?? numberOf(n);
    return { from: unit === "day" ? ago(many) : unit === "week" ? ago(7 * many) : ago(0, many * (unit === "year" ? 12 : 1)), to: ago(0) };
  });
  // "last year" is the one before this one, but "over the last year" goes on until today
  take("\\b(?:(?:the )?past|(?:in|over|during|within|for|throughout) the last) (week|month|year)\\b", ([, unit]) => ({ from: unit === "week" ? ago(7) : ago(0, unit === "year" ? 12 : 1), to: ago(0) }));
  take(`\\b(last|previous|this) (week|month|year)(?:'s)?\\b`, ([, which, unit]) => {
    const back = which === "this" ? 0 : 1;
    const monday = ((now.getDay() + 6) % 7) + 7 * back;
    if (unit === "week") return { from: ago(monday), to: ago(monday - 6) };
    if (unit === "month") return { from: iso(new Date(y, m - back, 1)), to: iso(new Date(y, m - back + 1, 0)) };
    return { from: `${y - back}-01-01`, to: `${y - back}-12-31` };
  });

  // ---- one day, month, quarter or year
  const quarter = ([, q, year = ""]: string[]): Span => ({ from: `${year}-${two(+q * 3 - 2)}-01`, to: `${year}-${two(+q * 3)}-31`, words: [`q${q}`, ...(year && [year])] });
  take(`\\b(?:in |during |from |of )?q([1-4])(?: of)?,? (${YEAR})(?!\\w)`, quarter);
  take("\\b(?:in|during|from|of) q([1-4])(?!\\w)", quarter);
  take(`\\b(?:on (?:the )?)?(${DAY})(?!\\w)`, ([, a]) => read(a));
  take(`\\b(?:in |during |from |of |throughout )?(?:the )?(${MONTH_OF})(?!\\w)`, ([, a]) => read(a));
  // "why this may hurt" isn't about May
  take(`\\b(?!this may (?!and |with |in |at |for |on |to )\\w)(?:in|during|from|of|throughout|last|this) (${MONTH}|${YEAR})(?!\\w)`, ([, a]) => read(a));
  take(`\\b(${MONTH}|${YEAR})${OWN_NOTES}`, ([, a]) => read(a));
  return { text, spans };
}

/** With a year: the latest one that has a note then, or else the latest one that has been. */
export function settle(span: Span, dates: Iterable<string>, now = new Date()): Span {
  if (!span.from.startsWith("-") && !span.to.startsWith("-")) return span;
  const today = iso(now);
  const at = (year: number): Span => {
    const over = span.from.startsWith("-") && span.to.startsWith("-") && span.to < span.from; // December to February
    return { ...span, from: span.from.startsWith("-") ? `${over ? year - 1 : year}${span.from}` : span.from, to: span.to.startsWith("-") ? `${year}${span.to}` : span.to };
  };
  const years = new Set([now.getFullYear(), now.getFullYear() - 1]);
  for (const d of dates) years.add(+d.slice(0, 4));
  const all = [...years].filter(Boolean).sort((a, b) => b - a).map(at);
  const been = all.filter((s) => (s.from === START ? s.to : s.from) <= today);
  const held = [...dates];
  return been.find((s) => held.some((d) => d >= s.from && d <= s.to)) ?? been[0];
}
