/** Turn one Markdown note into its title, date, tags, links and searchable sections. */

export interface Section {
  heading: string; // heading trail; when neighbours were merged, the heading they share
  headings: string[]; // every heading inside, for search
  startLine: number; // 1-based, inclusive
  endLine: number;
  from: number; // character range in the note's text
  to: number;
  text: string;
  tokens: number;
}

export interface ParsedNote {
  title: string;
  aliases: string[];
  date: string | null; // null when neither the note nor its filename has one
  tags: string[];
  links: string[]; // see linkKey
  text: string;
  sections: Section[];
}

/** A line as written, plus where it sits and what it weighs. */
interface Line {
  text: string;
  from: number;
  tokens: number;
  code: boolean;
}

interface Block {
  h1: string | null; // set when the block starts with a top-level heading
  trail: string[];
  headings: string[];
  start: number; // line indexes, end exclusive
  end: number;
  tokens: number;
  empty: boolean; // a heading with nothing under it yet
}

const TINY = 200;
const TARGET = 450;
const LIMIT = 500;
const OVERLAP = 60;
const CHUNK = 40; // pieces an oversized line is cut into

/** Roughly four characters per token, or one for scripts without spaces. */
export function countTokens(text: string): number {
  const wide = text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g)?.length ?? 0;
  return Math.ceil((text.length - wide) / 4 + wide);
}

/** How many characters from the start of a text fit into this many tokens. */
export function fitting(text: string, room: number): number {
  // a token is at most four characters
  let end = Math.min(text.length, room * 4);
  if (countTokens(text.slice(0, end)) > room)
    for (let low = 0; low < end; ) {
      const middle = Math.ceil((low + end) / 2);
      if (countTokens(text.slice(0, middle)) <= room) low = middle;
      else end = middle - 1;
    }
  return end;
}

/** Stored text uses plain line ends, so line numbers match any editor. */
export function cleanText(raw: string): string {
  return raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").normalize("NFC");
}

export function parseNote(path: string, raw: string): ParsedNote {
  const text = cleanText(raw);
  const lines = readLines(text);
  const bodyStart = frontmatterEnd(lines);
  const props = readProps(lines.slice(1, Math.max(1, bodyStart - 1)));

  const name = path.split("/").at(-1)!.replace(/\.md$/i, "");
  const blocks = readBlocks(lines, bodyStart);
  const h1s = blocks.flatMap((b) => b.h1 ?? []);
  // several H1s are chapters, not a title
  const title = h1s.length === 1 ? h1s[0] : name;

  const tags = new Set<string>();
  for (const v of [...(props.get("tags") ?? []), ...(props.get("tag") ?? [])])
    for (const t of v.split(/[\s,]+/)) addTag(tags, t);
  const links = new Set<string>();
  lines.forEach((line, i) => {
    if (line.code) return;
    const plain = line.text.replace(/`[^`]*`/g, " ");
    if (i >= bodyStart) for (const m of plain.matchAll(INLINE_TAG)) addTag(tags, m[1]);
    for (const m of plain.matchAll(WIKILINK)) addLink(links, m[1]);
    for (const m of plain.matchAll(MARKDOWN_LINK)) addLink(links, decode(m[1]));
  });

  return {
    title,
    aliases: [...(props.get("aliases") ?? []), ...(props.get("alias") ?? []), ...(props.get("title") ?? [])],
    date: findDate((props.get("date") ?? []).join(" ")) ?? findDate((props.get("created") ?? []).join(" ")) ?? findDate(name),
    tags: [...tags],
    links: [...links],
    text,
    sections: merge(blocks).flatMap((b) => split(text, lines, b)),
  };
}

// ---- lines and frontmatter --------------------------------------------------

function readLines(text: string): Line[] {
  let from = 0;
  let fence: { mark: string; size: number; quoted: boolean } | null = null;
  return text.split("\n").map((line) => {
    const start = from;
    from += line.length + 1;
    const quoted = /^\s*>/.test(line);
    const m = /^[\s>]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence?.quoted && !quoted) fence = null; // leaving the quote ends its code block
    let code = fence !== null;
    if (fence) {
      if (m && m[1][0] === fence.mark && m[1].length >= fence.size && !m[2].trim()) fence = null;
    } else if (m && !(m[1][0] === "`" && m[2].includes("`"))) {
      fence = { mark: m[1][0], size: m[1].length, quoted };
      code = true;
    }
    return { text: line, from: start, tokens: countTokens(line) + 1, code };
  });
}

/** Index of the first line after the frontmatter, or 0 when there is none. */
function frontmatterEnd(lines: Line[]): number {
  if (lines[0].text.trimEnd() !== "---") return 0;
  return lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l.text)) + 1;
}

/** The parts of YAML that Obsidian writes: values, inline lists and dashed lists. */
function readProps(lines: Line[]): Map<string, string[]> {
  const props = new Map<string, string[]>();
  let values: string[] = [];
  for (const { text } of lines) {
    const pair = /^([^\s:#-][^:]*):(?:\s+(.*))?$/.exec(text);
    const item = /^\s*-\s+(.*)$/.exec(text);
    if (pair) {
      props.set(pair[1].trim().toLowerCase(), (values = []));
      const value = (pair[2] ?? "").trim();
      const list = /^\[(?!\[)(.*)\]$/.exec(value);
      values.push(...(list ? list[1].split(",") : [value]).map(unquote).filter(Boolean));
    } else if (item) {
      const value = unquote(item[1]);
      if (value) values.push(value);
    }
  }
  return props;
}

const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, "$2").trim();

// ---- tags, links and dates --------------------------------------------------

// Obsidian wants a space before the "#", which also rules out links and URLs
const INLINE_TAG = /(?:^|\s)#([^\s#.,;:!?'"()[\]{}<>@$%^&*+=|\\~`\u2000-\u206f\u3000-\u303f]+)/gu;
const WIKILINK = /\[\[([^[\]|#^]*)(?:[#^][^[\]|]*)?(?:\|[^[\]]*)?\]\]/g;
const MARKDOWN_LINK = /\]\(<?(?![a-z][a-z\d+.-]*:)([^()<>]+?\.md)(?:#[^()<>]*)?>?\)/gi;

function addTag(tags: Set<string>, raw: string) {
  const tag = raw.replace(/^#/, "").replace(/\/+$/, "").normalize("NFC").toLowerCase();
  if (/\D/.test(tag)) tags.add(tag); // "#123" is an issue number, not a tag
}

function addLink(links: Set<string>, raw: string) {
  const key = linkKey(raw);
  if (key) links.add(key);
}

/** How links and paths are compared: no ".md", no leading "./", any case. */
export function linkKey(target: string): string {
  return target
    .replace(/\\$/, "") // "[[Note\|alias]]" inside a table
    .trim()
    .replace(/^(\.{0,2}\/)+/, "")
    .replace(/\.md$/i, "")
    .normalize("NFC")
    .toLowerCase();
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const MONTH =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const YEAR = "((?:19|20)\\d\\d)";
const DATES: [RegExp, (m: RegExpExecArray) => [string, string | number, string]][] = [
  [new RegExp(`(?<!\\d)${YEAR}([-/._ ])(\\d{1,2})\\2(\\d{1,2})(?!\\d)`), (m) => [m[1], m[3], m[4]]],
  // 20240305, or a longer id that starts with one
  [new RegExp(`(?<!\\d)${YEAR}(\\d\\d)(\\d\\d)(?:\\d{4}|\\d{6})?(?!\\d)`), (m) => [m[1], m[2], m[3]]],
  [new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?(?: of)?[ ._-]+${MONTH}\\.?,?[ ._-]+${YEAR}`, "i"), (m) => [m[3], month(m[2]), m[1]]],
  [new RegExp(`\\b${MONTH}\\.?[ ._-]+(\\d{1,2})(?:st|nd|rd|th)?,?[ ._-]+${YEAR}`, "i"), (m) => [m[3], month(m[1]), m[2]]],
  // day first, unless only the other order is a real date
  [new RegExp(`(?<!\\d)(\\d{1,2})([-/.])(\\d{1,2})\\2${YEAR}(?!\\d)`), (m) => (+m[3] > 12 ? [m[4], m[1], m[3]] : [m[4], m[3], m[1]])],
];
const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/** The first real date in a piece of text, as YYYY-MM-DD. */
export function findDate(text: string): string | null {
  for (const [pattern, read] of DATES) {
    const m = pattern.exec(text);
    if (!m) continue;
    const [y, mo, d] = read(m).map(Number);
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (date.getUTCMonth() === mo - 1 && date.getUTCDate() === d) return date.toISOString().slice(0, 10);
  }
  return null;
}

// ---- sections ---------------------------------------------------------------

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;

/** Heading text without the Markdown around it. */
function cleanHeading(raw = ""): string {
  return raw
    .replace(/(^|\s)#+\s*$/, "")
    .replace(/\[\[(?:[^[\]|]*\|)?([^[\]]*)\]\]/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .trim();
}

function readBlocks(lines: Line[], bodyStart: number): Block[] {
  const blocks: Block[] = [{ h1: null, trail: [], headings: [], start: 0, end: 0, tokens: 0, empty: true }];
  const stack: { level: number; text: string }[] = [];
  lines.forEach((line, i) => {
    let block = blocks[blocks.length - 1];
    const m = i >= bodyStart && !line.code ? HEADING.exec(line.text) : null;
    if (m) {
      while (stack.length && stack[stack.length - 1].level >= m[1].length) stack.pop();
      stack.push({ level: m[1].length, text: cleanHeading(m[2]) });
      const trail = stack.map((h) => h.text).filter(Boolean);
      const h1 = (m[1].length === 1 && trail.at(-1)) || null;
      // frontmatter alone above the first heading belongs with that heading
      if (blocks.length === 1 && block.empty && !block.trail.length) {
        Object.assign(block, { h1, trail, headings: trail });
      } else {
        block = { h1, trail, headings: trail, start: i, end: i, tokens: 0, empty: true };
        blocks.push(block);
      }
    } else if (i >= bodyStart && line.text.trim()) block.empty = false;
    block.end = i + 1;
    block.tokens += line.tokens;
  });
  return blocks;
}

const startsWith = (trail: string[], start: string[]) => start.every((h, i) => trail[i] === h);

/** Join tiny neighbours that sit under the same heading. */
function merge(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const b of blocks) {
    const last = out[out.length - 1];
    const inside = last && last.trail.length > 0 && b.trail.length > last.trail.length && startsWith(b.trail, last.trail);
    const parent = b.trail.slice(0, -1);
    const siblings =
      last && parent.length > 0 && last.trail.length === b.trail.length && startsWith(last.trail, parent);
    if (inside && last.empty) {
      // a heading with nothing of its own only introduces the next one
      Object.assign(last, { trail: b.trail, empty: b.empty });
    } else if ((inside || siblings) && last.tokens < TINY && b.tokens < TINY) {
      if (siblings) last.trail = parent;
      last.empty = last.empty && b.empty;
    } else {
      out.push({ ...b });
      continue;
    }
    last.headings = [...new Set([...last.headings, ...b.headings])];
    last.end = b.end;
    last.tokens += b.tokens;
  }
  return out;
}

interface Unit {
  line: number;
  from: number;
  to: number;
  tokens: number;
  paragraph: boolean; // a blank line follows
}

/** Cut a block that is too long at paragraph ends, then line ends, then spaces. */
function split(text: string, lines: Line[], block: Block): Section[] {
  const units: Unit[] = [];
  for (let i = block.start; i < block.end; i++) {
    const line = lines[i];
    const to = line.from + line.text.length;
    const paragraph = i + 1 >= block.end || (!lines[i + 1].text.trim() && !line.code);
    if (line.tokens <= TARGET) units.push({ line: i, from: line.from, to, tokens: line.tokens, paragraph });
    else for (const [a, b] of cutLine(text, line.from, to))
      units.push({ line: i, from: a, to: b, tokens: countTokens(text.slice(a, b)), paragraph: paragraph && b === to });
  }

  const out: Section[] = [];
  let left = units.reduce((sum, u) => sum + u.tokens, 0);
  let start = 0;
  for (;;) {
    let end = start;
    let size = 0;
    let breakAt = 0;
    while (end < units.length && (left <= LIMIT || size + units[end].tokens <= TARGET)) {
      size += units[end].tokens;
      end++;
      if (units[end - 1].paragraph && size >= TINY) breakAt = end;
    }
    if (end < units.length && breakAt) end = breakAt;
    const section = toSection(text, units.slice(start, end), block);
    if (section) out.push(section);
    if (end >= units.length) break;

    let next = end;
    let shared = 0;
    while (next - 1 > start && shared + units[next - 1].tokens <= OVERLAP) shared += units[--next].tokens;
    for (let i = start; i < next; i++) left -= units[i].tokens;
    start = next;
  }
  // a note with nothing in it can still be found by its title
  if (!out.length) out.push({ ...describe(block), startLine: block.start + 1, endLine: block.start + 1, from: 0, to: 0, text: "", tokens: 0 });
  return out;
}

const describe = (b: Block) => ({ heading: b.trail.join(" > "), headings: b.headings });

function toSection(text: string, units: Unit[], block: Block): Section | null {
  const filled = units.filter((u) => text.slice(u.from, u.to).trim());
  if (!filled.length) return null;
  const first = filled[0];
  const last = filled[filled.length - 1];
  const body = text.slice(first.from, last.to);
  return {
    ...describe(block),
    startLine: first.line + 1,
    endLine: last.line + 1,
    from: first.from,
    to: last.to,
    text: body,
    tokens: countTokens(body),
  };
}

/** Pieces of a line that is too long to keep whole, ending at a space where possible. */
export function* cutLine(text: string, from: number, to: number, size = CHUNK): Generator<[number, number]> {
  let start = from;
  while (start < to) {
    let end = start;
    for (let room = size; end < to && room > 0; end++) room -= text.charCodeAt(end) >= 0x3040 && text.charCodeAt(end) <= 0xd7af ? 1 : 0.25;
    if (end < to) {
      const space = text.slice(start, end).lastIndexOf(" ");
      if (space > 0) end = start + space + 1;
      else if (/[\uDC00-\uDFFF]/.test(text[end])) end++; // never cut a character in half
    }
    yield [start, end];
    start = end;
  }
}

/** One heading with everything below it, or the list of headings when there is no such one. */
export function readHeading(raw: string, wanted: string): { text: string } | { headings: string[] } {
  const text = cleanText(raw);
  const lines = readLines(text);
  const blocks = readBlocks(lines, frontmatterEnd(lines)).filter((b) => b.trail.length);
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const target = cleanHeading(wanted.normalize("NFC").replace(/^#+\s+/, ""));
  const start =
    blocks.find((b) => same(b.trail.join(" > "), target)) ?? blocks.find((b) => same(b.trail.at(-1)!, target));
  if (!start) return { headings: blocks.map((b) => b.trail.join(" > ")) };
  const after = blocks.slice(blocks.indexOf(start) + 1);
  const next = after.find((b) => b.trail.length <= start.trail.length || !startsWith(b.trail, start.trail));
  return { text: text.slice(lines[start.start].from, next ? lines[next.start].from : text.length) };
}
