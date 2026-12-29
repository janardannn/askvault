/**
 * The memory as a graph. Themes are the few central things, branches belong to
 * a theme or another branch, and points are single facts below a branch. Links
 * go across. It only ever changes in steps, so a change made on another device
 * can be repeated on top of this one, and taken back.
 */

export type NodeKind = "theme" | "branch" | "point";
export interface Origin {
  kind: "chat" | "report" | "note" | "self";
  /** Id of a chat or report, or the path of a note. */
  id: string;
  title: string;
  at: number;
}
export interface MemoryNode {
  id: string;
  kind: NodeKind;
  title: string;
  text: string;
  /** Null for themes alone. */
  parent: string | null;
  /** Both ends know about a link. */
  links: string[];
  from: Origin[];
  /** Said by the person, or concluded by askvault. */
  sure: "said" | "concluded";
  pinned?: true;
  at: number;
}
/** One change, kept so that it can be read and taken back. */
export interface Learned {
  id: string;
  at: number;
  from: Origin;
  /** What it did, in words. */
  did: { what: "added" | "changed" | "deleted"; id: string; title: string }[];
  /** The nodes as they were. Null for one that wasn't there. */
  before: Record<string, MemoryNode | null>;
}
export interface Graph {
  v: 1;
  nodes: Record<string, MemoryNode>;
  /** The latest first. */
  learned: Learned[];
  /** The last message that was learned from, by chat. */
  seen: Record<string, string>;
  /** US dollars, for all that was learned. */
  spent: number;
  /** When it was started. Chats from before are only learned from when asked. */
  since: number;
}

export type Step =
  | { do: "add"; id: string; kind: NodeKind; title: string; text?: string; parent?: string | null; links?: string[]; sure?: "said" | "concluded" }
  | { do: "change"; id: string; title?: string; text?: string; sure?: "said" | "concluded" }
  | { do: "move"; id: string; parent: string }
  | { do: "link" | "unlink"; id: string; to: string }
  | { do: "pin" | "unpin" | "delete"; id: string };

export const MOST = { nodes: 1_500, title: 80, text: 500, links: 12, from: 8, depth: 5, learned: 60 } as const;
export const EMPTY: Graph = { v: 1, nodes: {}, learned: [], seen: {}, spent: 0, since: 0 };

export const newNodeId = () => crypto.randomUUID().slice(0, 8);

const tidy = (text: string, most: number) => {
  const words = text.replace(/\s+/g, " ").trim();
  return words.length > most ? `${words.slice(0, most - 1).trimEnd()}…` : words;
};

export const childrenOf = (graph: Graph, id: string | null): MemoryNode[] => Object.values(graph.nodes).filter((n) => n.parent === id);

/** The node, then what it belongs to, up to its theme. */
export function pathOf(graph: Graph, id: string): MemoryNode[] {
  const out: MemoryNode[] = [];
  for (let n: MemoryNode | undefined = graph.nodes[id]; n && !out.includes(n); n = n.parent ? graph.nodes[n.parent] : undefined) out.push(n);
  return out;
}
export const themeOf = (graph: Graph, id: string): MemoryNode | undefined => pathOf(graph, id).at(-1);

/** The node and everything below it. */
export function branchOf(graph: Graph, id: string): string[] {
  const out = [id];
  for (const at of out) for (const n of childrenOf(graph, at)) if (!out.includes(n.id)) out.push(n.id);
  return out;
}

/**
 * Does the steps in order and leaves out any that make no sense: an unknown
 * node, a loop, a title without words, more than fits. `why` is null for a
 * change nobody needs to hear about.
 */
export function apply(graph: Graph, steps: Step[], why: { from: Origin; now?: number; /** For the change that is written down. */ id?: string } | null): Graph {
  const now = why?.now ?? Date.now();
  const nodes = { ...graph.nodes };
  const next: Graph = { ...graph, nodes };
  const before: Learned["before"] = {};
  const put = (id: string, node: MemoryNode | null) => {
    if (!(id in before)) before[id] = graph.nodes[id] ?? null;
    if (node) nodes[id] = node;
    else delete nodes[id];
  };
  const origins = (n: MemoryNode) => (why ? [why.from, ...n.from.filter((f) => f.kind !== why.from.kind || f.id !== why.from.id)].slice(0, MOST.from) : n.from);
  const link = (a: string, b: string) => {
    const [one, other] = [nodes[a], nodes[b]];
    if (!one || !other || a === b || one.links.includes(b) || one.parent === b || other.parent === a) return;
    if (one.links.length >= MOST.links || other.links.length >= MOST.links) return;
    put(a, { ...one, links: [...one.links, b] });
    put(b, { ...nodes[b], links: [...other.links, a] });
  };
  const unlink = (a: string, b: string) => {
    for (const [x, y] of [[a, b], [b, a]]) if (nodes[x]?.links.includes(y)) put(x, { ...nodes[x], links: nodes[x].links.filter((l) => l !== y) });
  };
  const fitsBelow = (parent: string | null | undefined): parent is string => !!parent && !!nodes[parent] && nodes[parent].kind !== "point" && pathOf(next, parent).length < MOST.depth;

  for (const step of steps) {
    if (step.do === "add") {
      const title = tidy(step.title, MOST.title);
      const fits = step.kind === "theme" ? !step.parent : fitsBelow(step.parent);
      if (!title || nodes[step.id] || !fits || Object.keys(nodes).length >= MOST.nodes) continue;
      put(step.id, {
        id: step.id, kind: step.kind, title, text: tidy(step.text ?? "", MOST.text), parent: step.kind === "theme" ? null : step.parent!,
        links: [], from: why ? [why.from] : [], sure: step.sure ?? "concluded", at: now,
      });
      for (const to of step.links ?? []) link(step.id, to);
      continue;
    }
    const node = nodes[step.id];
    if (!node) continue;
    if (step.do === "change") {
      const title = step.title === undefined ? node.title : tidy(step.title, MOST.title) || node.title;
      const text = step.text === undefined ? node.text : tidy(step.text, MOST.text);
      put(node.id, { ...node, title, text, sure: step.sure ?? node.sure, from: origins(node), at: now });
    } else if (step.do === "move") {
      if (node.kind === "theme" || !fitsBelow(step.parent) || branchOf(next, node.id).includes(step.parent)) continue;
      put(node.id, { ...node, parent: step.parent });
      unlink(node.id, step.parent);
    } else if (step.do === "link") link(node.id, step.to);
    else if (step.do === "unlink") unlink(node.id, step.to);
    else if (step.do === "pin") put(node.id, { ...node, pinned: true });
    else if (step.do === "unpin") {
      const { pinned: _, ...rest } = node;
      put(node.id, rest);
    } else {
      for (const id of branchOf(next, node.id)) {
        for (const to of nodes[id].links) unlink(id, to);
        put(id, null);
      }
    }
  }

  const did = Object.entries(before).flatMap(([id, was]): Learned["did"] => {
    const is = nodes[id];
    if (!was) return is ? [{ what: "added", id, title: is.title }] : [];
    if (!is) return [{ what: "deleted", id, title: was.title }];
    return is.title !== was.title || is.text !== was.text || is.parent !== was.parent ? [{ what: "changed", id, title: is.title }] : [];
  });
  if (why && did.length) next.learned = [{ id: why.id ?? newNodeId(), at: now, from: why.from, did, before }, ...graph.learned].slice(0, MOST.learned);
  return next;
}

/** Puts back what one change did. What was changed again since stays as it is, with everything it hangs from. */
export function takeBack(graph: Graph, learnedId: string): Graph {
  const at = graph.learned.findIndex((l) => l.id === learnedId);
  if (at < 0) return graph;
  const nodes = { ...graph.nodes };
  const later = new Set(graph.learned.slice(0, at).flatMap((l) => Object.keys(l.before)));
  for (const [id, was] of Object.entries(graph.learned[at].before)) {
    if (later.has(id)) continue;
    if (was) nodes[id] = was;
    else delete nodes[id];
  }
  for (const id of Object.keys(nodes)) for (const above of graph.nodes[id] ? pathOf(graph, id) : []) nodes[above.id] ??= above;
  return sound({ ...graph, nodes, learned: graph.learned.filter((l) => l.id !== learnedId) });
}

const isText = (x: unknown): x is string => typeof x === "string";
const KINDS: unknown[] = ["theme", "branch", "point"];

/** A graph that can be shown and used, whatever was saved: no loops, no ends that lead nowhere. */
export function sound(saved: unknown): Graph {
  const { nodes, learned, seen, spent, since } = (saved ?? {}) as Partial<Graph>;
  const good = Object.fromEntries(
    Object.entries(nodes ?? {}).filter(([id, n]) => n && n.id === id && KINDS.includes(n.kind) && isText(n.title) && isText(n.text) && Array.isArray(n.links) && Array.isArray(n.from)),
  );
  // what hangs in the air, or in a loop, goes. Several rounds, since one can hang from another
  for (;;) {
    const lost = Object.values(good).filter((n) => {
      if (n.kind === "theme") return n.parent !== null;
      const path = pathOf({ ...EMPTY, nodes: good }, n.id);
      return path.at(-1)!.kind !== "theme";
    });
    if (!lost.length) break;
    for (const n of lost) delete good[n.id];
  }
  for (const n of Object.values(good)) {
    const links = [...new Set(n.links)].filter((to) => to !== n.id && good[to]);
    if (links.length !== n.links.length) good[n.id] = { ...n, links };
  }
  for (const n of Object.values(good)) for (const to of n.links) if (!good[to].links.includes(n.id)) good[to] = { ...good[to], links: [...good[to].links, n.id] };
  return {
    v: 1,
    nodes: good,
    learned: Array.isArray(learned) ? learned.filter((l) => l && Array.isArray(l.did) && l.before && l.from) : [],
    seen: Object.fromEntries(Object.entries(seen ?? {}).filter(([, id]) => isText(id))),
    spent: typeof spent === "number" ? spent : 0,
    since: typeof since === "number" ? since : 0,
  };
}

/** Every node on a line, indented below what it belongs to, with short numbers that a model can point to. */
export function outline(graph: Graph, most = Infinity): { text: string; ids: string[] } {
  const ids: string[] = [];
  const lines: string[] = [];
  let length = 0;
  const walk = (n: MemoryNode, depth: number) => {
    if (length > most) return;
    ids.push(n.id);
    const line = `${"  ".repeat(depth)}#${ids.length} ${n.kind}: ${n.title}${n.text ? ` | ${n.text}` : ""}`;
    lines.push(line);
    length += line.length;
    for (const child of childrenOf(graph, n.id)) walk(child, depth + 1);
  };
  // what was changed last first, so that is what fits
  for (const theme of childrenOf(graph, null).sort((a, b) => b.at - a.at)) walk(theme, 0);
  return { text: lines.join("\n"), ids };
}
