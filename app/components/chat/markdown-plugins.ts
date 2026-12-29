/** Small steps between Markdown and the screen: note links, and highlighting by source line. */

import type { Element, ElementContent, Root, RootContent, Text } from "hast";
import { findMentions, type NoteIndex } from "@/app/lib/note-index";

type Parent = { children: (RootContent | ElementContent)[] };

const element = (tagName: string, properties: Element["properties"], children: ElementContent[]): Element => ({
  type: "element",
  tagName,
  properties,
  children,
});

/** Turns every mention of a real note into a <note-mention>, except inside links and code blocks. */
export function rehypeNotes(idx: NoteIndex | null) {
  const walk = (parent: Parent) => {
    parent.children = parent.children.flatMap((child): ElementContent[] => {
      if (child.type === "element" && child.tagName !== "a" && child.tagName !== "pre") walk(child);
      if (child.type !== "text") return [child as ElementContent];
      const mentions = findMentions(child.value, idx);
      if (!mentions.length) return [child];
      const out: ElementContent[] = [];
      let at = 0;
      for (const m of mentions) {
        if (m.start > at) out.push({ type: "text", value: child.value.slice(at, m.start) });
        out.push(
          element("note-mention", { dataPath: m.path, dataLine: m.line, dataHeading: m.heading }, [
            { type: "text", value: m.label },
          ]),
        );
        at = m.end;
      }
      if (at < child.value.length) out.push({ type: "text", value: child.value.slice(at) });
      return out;
    });
  };
  return (tree: Root) => walk(tree);
}

/** What starts afresh: nothing was said yet when one of these begins. */
const BLOCKS = new Set(["p", "li", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "dt", "dd"]);
const WORDS = /[\p{L}\p{N}]/u;
/** Only this between two notes makes them one list. */
const BETWEEN = /^[\s,;&/+]*(?:and|or|und|oder|et|y|e)?[\s,;&]*$/iu;

/** After these a sentence needs a word, and a number wouldn't be one: "it is in 2". */
const NEEDS_NAME = /(?:^|[\s([])(?:in|into|from|see|at|of|on|per|to|by|with|within|under|like|and|or|is|are|was|the|your|this|note|notes|file|open|read|called|named|titled)[\s"“'‘]+$/iu;

const isMention = (node: ElementContent | RootContent | undefined) => node?.type === "element" && node.tagName === "note-mention";
const isMark = (node: ElementContent | RootContent | undefined) => node?.type === "element" && isMention(node) && node.properties.dataAs === "mark";

/**
 * Makes the paths in an answer short. After words, a path is a reference, so it
 * becomes a small mark. Where a line begins with it, or a sentence needs it as
 * a word, it shows the name of the note. Goes after `rehypeNotes`.
 */
export function rehypeMarks() {
  interface Line {
    hasWords: boolean;
    since: string; // the text after the last note
    last: "mark" | "name" | null;
  }
  const walk = (parent: Parent, line: Line) => {
    withLinks(parent.children);
    for (const child of parent.children) {
      if (child.type === "text") {
        line.since += child.value;
        line.hasWords ||= WORDS.test(child.value);
      } else if (isMention(child)) {
        const { properties, children: [said] } = child as Element;
        if (said?.type === "text" && /\.md\b/i.test(said.value)) {
          properties.dataAs = line.last && BETWEEN.test(line.since) ? line.last : line.hasWords && !NEEDS_NAME.test(line.since) ? "mark" : "name";
          line.last = properties.dataAs as Line["last"];
        } else line.last = null; // it has a name of its own already
        line.since = "";
        line.hasWords = true;
      } else if (child.type === "element") walk(child, BLOCKS.has(child.tagName) ? { hasWords: false, since: "", last: null } : line);
    }
    // models put paths in `code`, which is for reading them letter by letter
    parent.children = parent.children.flatMap((child) => (child.type === "element" && child.tagName === "code" && child.children.length === 1 && isMention(child.children[0]) ? child.children : [child])) as Parent["children"];
    withoutParentheses(parent.children);
  };
  return (tree: Root) => walk(tree, { hasWords: false, since: "", last: null });
}

/** `[the plan](Work/Launch plan.md)` is no link in Markdown, because of the space. It was meant as one, so it gets its words. */
function withLinks(children: Parent["children"]) {
  children.forEach((mention, i) => {
    const [before, after] = [children[i - 1], children[i + 1]];
    if (!isMention(mention) || before?.type !== "text" || after?.type !== "text" || !/^>?\)/.test(after.value)) return;
    const [all, words] = /\[([^[\]]+)\]\(<?$/.exec(before.value) ?? [];
    if (!all) return;
    before.value = before.value.slice(0, -all.length);
    after.value = after.value.replace(/^>?\)/, "");
    (mention as Element).children = [{ type: "text", value: words }];
  });
}

/** "(" and ")" around nothing but marks say no more than the marks do. */
function withoutParentheses(children: Parent["children"]) {
  children.forEach((open, i) => {
    if (open.type !== "text" || !open.value.endsWith("(") || !isMark(children[i + 1])) return;
    let at = i + 1;
    for (let next = children[at]; isMark(next) || (next?.type === "text" && BETWEEN.test(next.value)); next = children[at]) at++;
    const close = children[at];
    if (close?.type !== "text" || !close.value.startsWith(")")) return;
    open.value = open.value.slice(0, -1);
    close.value = close.value.slice(1);
  });
}

/** Tags that only format what is in them, and are safe to follow. */
const FORMATS = new Set(["b", "strong", "i", "em", "u", "s", "del", "ins", "sub", "sup", "mark", "kbd", "code", "small"]);
/** Tags that say nothing without their looks, so only what is in them is shown. */
const LAYOUT = new Set(["p", "div", "span", "center", "font", "section", "article", "header", "footer", "main", "details", "summary", "figure", "figcaption", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "table", "thead", "tbody", "tr", "td", "th", "blockquote", "html", "body", "wbr"]);
const TAG = /<(\/?)([a-z][a-z0-9]*)\b[^>]*>/gi;
const NOT_SHOWN = /<!--[\s\S]*?(-->|$)|<!doctype[^>]*>|<(style|script|head|title)\b[\s\S]*?<\/\2>/gi;

/** "Put it between <b> and </b>" is about the tags. */
const ONLY_NAMED = /^\s*(?:and|or|to|…|\.\.\.)\s*$/i;

interface Tag {
  name: string;
  from: number; // in the HTML it is in
  to: number;
  closes: boolean;
  /** What becomes of it. It stays as it was written unless it turns out to be in use. */
  does: "stay" | "go" | "break" | "start" | "end";
}

/** Which tags of a parent are in use, and which are only written about: those have no partner. */
function tagsIn(htmls: string[], isBlock: boolean, between: (from: [number, Tag], to: [number, Tag]) => string): Tag[][] {
  const open: { tag: Tag; at: number; crossed: boolean }[] = [];
  return htmls.map((html, at) => {
    const tags: Tag[] = [];
    for (const m of html.matchAll(TAG)) {
      const name = m[2].toLowerCase();
      const tag: Tag = { name, from: m.index, to: m.index + m[0].length, closes: !!m[1], does: "stay" };
      if (name === "br" || name === "hr") tag.does = "break";
      else if (!FORMATS.has(name) && !LAYOUT.has(name)) continue;
      else if (!tag.closes) open.push({ tag, at, crossed: false });
      else {
        const i = open.map((o) => o.tag.name).lastIndexOf(name);
        if (i >= 0) {
          const [first] = open.splice(i, 1);
          for (const o of open.slice(i)) o.crossed = true;
          if (!ONLY_NAMED.test(between([first.at, first.tag], [at, tag]))) {
            const formats = FORMATS.has(name) && !first.crossed;
            first.tag.does = formats ? "start" : "go";
            tag.does = formats ? "end" : "go";
          }
        }
      }
      tags.push(tag);
    }
    // real HTML leaves out some of the ends, and an answer that is still being written has them later
    if (isBlock)
      for (const tag of tags) {
        const line = html.slice(html.lastIndexOf("\n", tag.from - 1) + 1).split("\n")[0];
        if (tag.does === "stay" && LAYOUT.has(tag.name) && (!line.replace(TAG, "").trim() || tags.some((t) => t.does === "go"))) tag.does = "go";
      }
    return tags;
  });
}

/**
 * Models and notes mix HTML into Markdown, which would show as code. Line breaks
 * and simple formatting work, and layout is left out. A tag without its partner,
 * or one that isn't HTML, such as <T> in a text about code, stays as it was
 * written. Nothing is loaded.
 */
export function rehypeTags() {
  const walk = (parent: Parent & { type?: string; tagName?: string }) => {
    for (const child of parent.children) if (child.type === "element") walk(child);
    const htmlOf = (child: Parent["children"][number]) =>
      (child.type as string) === "raw" ? (child as unknown as { value: string }).value.replace(NOT_SHOWN, "") : null;
    const htmls = parent.children.map(htmlOf);
    if (htmls.every((h) => h === null)) return;

    const holdsBlocks = parent.type === "root" || parent.tagName === "li" || parent.tagName === "blockquote";
    const isBlock = holdsBlocks && parent.children.every((c) => c.type !== "text" || !c.value.trim());
    const tags = tagsIn(htmls.map((h) => h ?? ""), isBlock, ([a, first], [b, last]) => {
      if (a === b) return htmls[a]!.slice(first.to, last.from);
      const inside = parent.children.slice(a + 1, b).map((c, i) => htmls[a + 1 + i] ?? (c.type === "text" ? c.value : "\u0000"));
      return htmls[a]!.slice(first.to) + inside.join("") + htmls[b]!.slice(0, last.from);
    });

    const out: Parent["children"] = [];
    const starts: number[] = []; // where the formatting that isn't closed yet begins in `out`
    parent.children.forEach((child, i) => {
      const html = htmls[i];
      if (html === null) return void out.push(child);
      const say = (value: string) => value && out.push({ type: "text", value });
      let at = 0;
      for (const { name, from, to, does } of tags[i]) {
        if (does === "stay") continue;
        say(html.slice(at, from));
        at = to;
        if (does === "break") out.push(element("br", {}, []));
        else if (does === "start") starts.push(out.length);
        else if (does === "end") out.push(element(name, {}, out.splice(starts.pop()!) as ElementContent[]));
      }
      say(html.slice(at));
    });
    parent.children = out;
  };
  return (tree: Root) => walk(tree);
}

const LEAF = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "tr", "hr"]);
const HOLDS = new Set(["ul", "ol", "li", "blockquote", "table", "thead", "tbody"]);

/**
 * Marks what sits on lines `start` to `end` of the source. Blocks fully inside
 * get a class; where only some lines of a paragraph count, just those are marked.
 */
export function rehypeLines(start: number, end: number) {
  const markLines = (node: Text): ElementContent[] => {
    const first = node.position?.start.line;
    if (first === undefined) return [node];
    const lines = node.value.split("\n");
    return lines.flatMap((value, i): ElementContent[] => {
      const line = first + i;
      const text: Text = { type: "text", value: i < lines.length - 1 ? `${value}\n` : value };
      return value && line >= start && line <= end ? [element("mark", { className: ["hl-line"] }, [text])] : [text];
    });
  };
  const inline = (el: Element) => {
    el.children = el.children.flatMap((c) => {
      if (c.type === "element" && !LEAF.has(c.tagName) && !HOLDS.has(c.tagName)) inline(c);
      return c.type === "text" ? markLines(c) : [c];
    });
  };
  const walk = (parent: Parent) => {
    for (const child of parent.children) {
      if (child.type !== "element" || !child.position) continue;
      const from = child.position.start.line;
      const to = child.position.end.line;
      if (to < start || from > end) continue;
      const whole = from >= start && to <= end;
      const leaf = LEAF.has(child.tagName) || (child.tagName === "li" && !child.children.some((c) => c.type === "element" && (LEAF.has(c.tagName) || HOLDS.has(c.tagName))));
      if (leaf && (whole || child.tagName === "pre" || child.tagName === "tr")) {
        child.properties = { ...child.properties, className: ["hl"] };
      } else if (leaf) {
        inline(child);
      } else {
        walk(child);
        if (child.tagName === "li") inline(child);
      }
    }
  };
  return (tree: Root) => walk(tree);
}

/** Blanks out the properties at the top of a note, so line numbers still hold. */
export function blankFrontmatter(text: string): string {
  const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?=\r?\n|$)/.exec(text);
  return m ? m[0].replace(/[^\n]/g, "") + text.slice(m[0].length) : text;
}
