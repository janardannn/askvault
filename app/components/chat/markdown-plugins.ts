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
