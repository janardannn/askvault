/** Finds which lines of a note are selected on screen, in both views, and what they say in the file. */

import type { Element, ElementContent, Root, RootContent } from "hast";

type Child = RootContent | ElementContent;
type Parent = Root | Element;

const BLOCKS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "ul", "ol", "li", "blockquote", "thead", "tbody", "tr", "th", "td", "hr", "br", "table"]);
const lines = (from: number, to: number) => ({ dataLine: from, dataEnd: to });
const wrap = (from: number, to: number, child: ElementContent): Element => ({
  type: "element",
  tagName: "span",
  properties: lines(from, to),
  children: [child],
  position: child.position,
});

/** One span for every line, so each word on screen knows its own. */
function wrapLines(value: string, first: number, make: (value: string) => ElementContent): ElementContent[] {
  return value.split("\n").flatMap((line, i): ElementContent[] => {
    const at = first + i;
    const child = { ...make(line), position: { start: { line: at, column: 1 }, end: { line: at, column: 1 } } };
    return [...(i ? [{ type: "text" as const, value: "\n" }] : []), ...(line.trim() ? [wrap(at, at, child)] : line ? [make(line)] : [])];
  });
}

/**
 * Writes the lines of the file on what is drawn from them, as data-line and
 * data-end. The Markdown parser keeps the position of every node; paragraphs
 * and code that run over several lines are cut up, so each line has its own.
 */
export function rehypeSource() {
  const walk = (parent: Parent) => {
    parent.children = (parent.children as Child[]).flatMap((child): ElementContent[] => {
      const from = child.position?.start.line;
      const to = child.position?.end.line;
      if (child.type === "text" || child.type === "raw") {
        // a line break written as a code, such as &#10;, would throw the count off
        const exact = from !== undefined && child.value.split("\n").length === to! - from + 1;
        return exact ? wrapLines(child.value, from, (value) => ({ type: child.type, value }) as ElementContent) : [child as ElementContent];
      }
      if (child.type !== "element") return [child as ElementContent];
      if (child.tagName === "pre") markCode(child);
      else if (from === undefined || from !== to) walk(child);
      if (from === undefined || to === undefined) return [child];
      // links, pictures and tables are drawn without these properties, so inside a sentence they get a span around them
      if (!BLOCKS.has(child.tagName)) return [wrap(from, to, child)];
      child.properties = { ...child.properties, ...lines(from, to) };
      return [child];
    }) as typeof parent.children;
  };
  return (tree: Root) => walk(tree);
}

/** Code has no positions of its own. Its first line comes after the fence, if there is one. */
function markCode(pre: Element) {
  const code = pre.children[0];
  const text = code?.type === "element" ? code.children[0] : undefined;
  if (code?.type !== "element" || text?.type !== "text" || !pre.position) return;
  const { start, end } = pre.position;
  const count = text.value.replace(/\n$/, "").split("\n").length;
  code.children = wrapLines(text.value, start.line + (end.line - start.line + 1 > count ? 1 : 0), (value) => ({ type: "text", value }));
}

export interface Picked {
  startLine: number;
  endLine: number;
  /** Taken from the file, never from the screen. */
  text: string;
}

/** "line 3", "lines 3 to 8" */
export const linesText = ({ startLine, endLine }: Pick<Picked, "startLine" | "endLine">) =>
  endLine > startLine ? `lines ${startLine} to ${endLine}` : `line ${startLine}`;

/**
 * The part of the selection that is inside `root`. When the selected words are
 * in the file just as they are on screen, only they are taken. When there is
 * formatting between them, it is every line they are on, in full.
 */
export function pickedIn(root: HTMLElement, note: string, range: Range): Picked | null {
  if (range.collapsed || !range.intersectsNode(root)) return null;
  let startLine = 0;
  let endLine = 0;
  let shown = "";
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    if (!range.intersectsNode(node)) {
      if (startLine) break;
      continue;
    }
    const at = node.parentElement?.closest<HTMLElement>("[data-line]");
    if (!at || !root.contains(at)) continue;
    const whole = node.nodeValue ?? "";
    const part = whole.slice(node === range.startContainer ? range.startOffset : 0, node === range.endContainer ? range.endOffset : undefined);
    if (!part.trim() && !startLine) continue;
    const [from, to] = [Number(at.dataset.line), Number(at.dataset.end)];
    if (!part.trim() && to > from) continue; // the space between two blocks, not something in the note
    if (startLine && from > endLine) {
      if (!part.trim()) continue;
      shown += "\n".repeat(from - endLine);
    }
    startLine ||= from;
    endLine = Math.max(endLine, to);
    shown += part;
  }
  if (!startLine) return null;
  const whole = note.split("\n").slice(startLine - 1, endLine).join("\n");
  const exact = shown.trim();
  return { startLine, endLine, text: whole.includes(exact) ? exact : whole };
}
