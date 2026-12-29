/**
 * Finds what in the memory is close to a question in meaning, with the same model
 * and company that search by meaning was agreed for. The numbers stay in this tab:
 * making them again costs next to nothing.
 */

import type { EmbedConfig } from "../engine/embed";
import type { Graph, MemoryNode } from "./graph";

const BATCH = 64;
const MOST_CLOSE = 8;
/** With fewer entries, "closer than usual" says nothing. */
const FEW = 8;
/** How far above the usual closeness an entry has to be, in standard deviations. */
const STANDS_OUT = 1.4;
/** An answer shouldn't have to wait for this. */
const PATIENCE = 1_500;

export type Embed = (cfg: EmbedConfig, texts: () => string[], opts: { signal?: AbortSignal; tries?: number; timeout?: number }) => Promise<number[][]>;

const textOf = (n: MemoryNode) => (n.text ? `${n.title}. ${n.text}` : n.title);
const unit = (v: number[]) => {
  const length = Math.hypot(...v) || 1;
  return Float32Array.from(v, (x) => x / length);
};
const dot = (a: Float32Array, b: Float32Array) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
};

export class Meaning {
  private known = new Map<string, Float32Array>(); // by text
  private model = "";
  private working: Promise<void> | null = null;

  constructor(
    private embed: Embed,
    /** Null while search by meaning is off. */
    private getConfig: () => EmbedConfig | null,
  ) {}

  /** Makes the numbers for what is new. It may fail: the next question tries again. */
  prepare(graph: Graph): Promise<void> {
    return (this.working ??= this.run(graph).finally(() => (this.working = null)));
  }
  private async run(graph: Graph) {
    const cfg = this.getConfig();
    if (!cfg) return;
    if (cfg.model !== this.model) {
      this.known.clear();
      this.model = cfg.model;
    }
    const texts = new Set(Object.values(graph.nodes).map(textOf));
    for (const text of this.known.keys()) if (!texts.has(text)) this.known.delete(text);
    const missing = [...texts].filter((t) => !this.known.has(t));
    for (let i = 0; i < missing.length; i += BATCH) {
      const batch = missing.slice(i, i + BATCH);
      const vectors = await this.embed(cfg, () => batch, { tries: 2 });
      batch.forEach((text, j) => this.known.set(text, unit(vectors[j])));
    }
  }

  /** Ids of the closest entries, the best first. Empty when it is off, takes too long, or fails. */
  async closeTo(graph: Graph, question: string): Promise<string[]> {
    const cfg = this.getConfig();
    const nodes = Object.values(graph.nodes);
    if (!cfg || !nodes.length || !question.trim()) return [];
    const signal = AbortSignal.timeout(PATIENCE);
    const find = async () => {
      const [[asked]] = await Promise.all([this.embed(cfg, () => [question.slice(0, 4_000)], { signal, tries: 1, timeout: PATIENCE }), this.prepare(graph)]);
      const to = unit(asked);
      const scored = nodes.flatMap((n) => {
        const own = this.known.get(textOf(n));
        return own?.length === to.length ? [{ id: n.id, score: dot(own, to) }] : [];
      });
      const mean = scored.reduce((sum, s) => sum + s.score, 0) / scored.length;
      const spread = Math.sqrt(scored.reduce((sum, s) => sum + (s.score - mean) ** 2, 0) / scored.length);
      const near = scored.length < FEW ? scored : scored.filter((s) => s.score > mean + STANDS_OUT * spread);
      return near.sort((a, b) => b.score - a.score).slice(0, scored.length < FEW ? 2 : MOST_CLOSE).map((s) => s.id);
    };
    const late = new Promise<string[]>((resolve) => signal.addEventListener("abort", () => resolve([]), { once: true }));
    return Promise.race([find().catch(() => []), late]);
  }
}
