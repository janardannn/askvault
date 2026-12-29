/** Where the nodes of the memory stand. Themes keep apart, and what belongs together pulls together, until it all comes to rest. */

import { childrenOf, themeOf, type Graph } from "./graph";

export interface Dot {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  /** 0 for a theme, and one more for each step below it. */
  depth: number;
  /** Which of the themes it belongs to, for its colour. */
  theme: number;
}
interface Spring {
  a: Dot;
  b: Dot;
  length: number;
  pull: number;
}

const CELL = 170; // beyond this nobody pushes anybody
const RADIUS = [15, 8, 6, 5, 4.5];

/** How far something stands from what it belongs to. More of them need more room. */
const lengthFrom = (parent: Dot, siblings: number) => (parent.depth ? 36 + Math.min(70, siblings * 4) : 74 + Math.min(90, siblings * 5)) + parent.r;

/** The same id always starts at the same place, so that the picture doesn't change with every visit. */
function angleOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) / 2 ** 32) * Math.PI * 2;
}

export class Layout {
  readonly dots = new Map<string, Dot>();
  private springs: Spring[] = [];
  private heat = 0;
  private held: Dot | null = null;

  /** Takes over what the graph is now. Nodes that were there stay where they are. */
  set(graph: Graph): void {
    const themes = childrenOf(graph, null).sort((a, b) => a.id.localeCompare(b.id));
    const at = new Map(themes.map((t, i) => [t.id, i]));
    const ring = 130 + themes.length * 34;
    const nodes: { id: string; depth: number }[] = themes.map((t) => ({ id: t.id, depth: 0 }));
    const below = new Map<string, string[]>();
    for (const n of Object.values(graph.nodes)) if (n.parent) below.set(n.parent, [...(below.get(n.parent) ?? []), n.id]);
    for (const n of nodes) for (const id of below.get(n.id) ?? []) nodes.push({ id, depth: n.depth + 1 });

    const before = new Set(this.dots.keys());
    for (const { id, depth } of nodes) {
      const node = graph.nodes[id];
      const more = Math.min(6, Math.sqrt((below.get(id)?.length ?? 0) + node.links.length));
      const r = (RADIUS[depth] ?? 4) + more * (depth ? 0.7 : 1.5);
      const theme = at.get(themeOf(graph, id)!.id)!;
      const known = this.dots.get(id);
      if (known) {
        Object.assign(known, { r, depth, theme });
        before.delete(id);
        continue;
      }
      const parent = node.parent ? this.dots.get(node.parent) : null;
      const siblings = node.parent ? below.get(node.parent)! : [];
      const place = siblings.indexOf(id);
      // branches go all around their theme. What is further out fans away from the middle of it
      const angle = !parent
        ? (theme / Math.max(1, themes.length)) * Math.PI * 2 - Math.PI / 2
        : depth === 1
          ? angleOf(node.parent!) + (place / siblings.length) * Math.PI * 2
          : this.outward(graph, node.parent!) + ((place + 0.5) / siblings.length - 0.5) * Math.min(4, siblings.length * 0.7);
      const far = parent ? lengthFrom(parent, siblings.length) : themes.length > 1 ? ring : 0;
      this.dots.set(id, { id, x: (parent?.x ?? 0) + Math.cos(angle) * far, y: (parent?.y ?? 0) + Math.sin(angle) * far, vx: 0, vy: 0, r, depth, theme });
    }
    for (const id of before) this.dots.delete(id);

    this.springs = [];
    for (const n of Object.values(graph.nodes)) {
      const a = this.dots.get(n.id);
      if (!a) continue;
      const parent = n.parent && this.dots.get(n.parent);
      if (parent) this.springs.push({ a, b: parent, length: lengthFrom(parent, below.get(n.parent!)!.length), pull: 0.09 });
      for (const to of n.links) {
        const b = this.dots.get(to);
        if (b && n.id < to) this.springs.push({ a, b, length: 190, pull: 0.006 });
      }
    }
    this.heat = 1;
  }

  private outward(graph: Graph, id: string): number {
    const [dot, above] = [this.dots.get(id)!, this.dots.get(graph.nodes[id].parent!)!];
    return Math.atan2(dot.y - above.y, dot.x - above.x);
  }

  /** One small step. False when all have come to rest. */
  tick(): boolean {
    if (this.heat < 0.01 && !this.held) return false;
    const cells = new Map<string, Dot[]>();
    for (const d of this.dots.values()) {
      const cell = `${Math.floor(d.x / CELL)},${Math.floor(d.y / CELL)}`;
      const there = cells.get(cell);
      if (there) there.push(d);
      else cells.set(cell, [d]);
    }
    for (const [cell, own] of cells) {
      const [cx, cy] = cell.split(",").map(Number);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          const near = cells.get(`${cx + dx},${cy + dy}`);
          if (near) for (const a of own) for (const b of near) if (a.id < b.id) this.push(a, b);
        }
    }
    for (const { a, b, length, pull } of this.springs) {
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const far = Math.hypot(dx, dy) || 1;
      const f = ((far - length) / far) * pull * this.heat;
      // what is higher up gives way less
      const share = a.depth > b.depth ? 0.8 : a.depth < b.depth ? 0.2 : 0.5;
      a.vx += dx * f * share * 2;
      a.vy += dy * f * share * 2;
      b.vx -= dx * f * (1 - share) * 2;
      b.vy -= dy * f * (1 - share) * 2;
    }
    for (const d of this.dots.values()) {
      if (d === this.held) {
        d.vx = d.vy = 0;
        continue;
      }
      const home = d.depth ? 0 : 0.0035 * this.heat; // only themes are drawn to the middle, or everything would lean that way
      d.vx = (d.vx - d.x * home) * 0.82;
      d.vy = (d.vy - d.y * home) * 0.82;
      const speed = Math.hypot(d.vx, d.vy);
      const most = speed > 24 ? 24 / speed : 1;
      d.x += d.vx * most;
      d.y += d.vy * most;
    }
    this.heat = this.held ? Math.max(0.25, this.heat * 0.985) : this.heat * 0.985;
    return true;
  }

  private push(a: Dot, b: Dot) {
    let [dx, dy] = [b.x - a.x, b.y - a.y];
    if (!dx && !dy) [dx, dy] = [Math.cos(angleOf(a.id)), Math.sin(angleOf(a.id))];
    const far = Math.max(8, Math.hypot(dx, dy));
    if (far > CELL) return;
    const big = a.depth === 0 && b.depth === 0 ? 9 : a.depth === 0 || b.depth === 0 ? 2.4 : 1;
    const f = ((320 * big) / (far * far)) * (1 - far / CELL) * this.heat;
    a.vx -= (dx / far) * f;
    a.vy -= (dy / far) * f;
    b.vx += (dx / far) * f;
    b.vy += (dy / far) * f;
  }

  /** Straight to the end, for people who want less motion. */
  settle(): void {
    for (let i = 0; i < 400 && this.tick(); i++);
  }
  hold(id: string, x: number, y: number): void {
    const dot = this.dots.get(id);
    if (!dot) return;
    this.held = dot;
    Object.assign(dot, { x, y });
    this.heat = Math.max(this.heat, 0.35);
  }
  release(): void {
    this.held = null;
  }

  /** The nearest one that is touched, or null. */
  at(x: number, y: number, slack: number): Dot | null {
    let best: Dot | null = null;
    let least = Infinity;
    for (const d of this.dots.values()) {
      const far = Math.hypot(d.x - x, d.y - y) - d.r;
      if (far < slack && far < least) [best, least] = [d, far];
    }
    return best;
  }
  bounds(ids?: ReadonlySet<string>): { x: number; y: number; width: number; height: number } {
    const all = [...this.dots.values()].filter((d) => !ids || ids.has(d.id));
    if (!all.length) return { x: 0, y: 0, width: 0, height: 0 };
    const [xs, ys] = [all.map((d) => d.x), all.map((d) => d.y)];
    const [left, top, right, bottom] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    return { x: (left + right) / 2, y: (top + bottom) / 2, width: right - left, height: bottom - top };
  }
}
