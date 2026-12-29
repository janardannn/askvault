/**
 * Reranking: a second model reads the best matches of one search and says which
 * fit the question best. Like embed.ts this uses the network, so it is only
 * called with a config the user agreed to.
 */

import { OPENROUTER } from "../api";
import { problemIn } from "../problem";
import { askOpenRouter } from "../remote";
import { embedInput } from "./indexer";
import type { EngineConfig, SectionHit } from "./protocol";
import { rows, type Db } from "./schema";

export type RerankConfig = NonNullable<EngineConfig["rerank"]>;

const URL = `${OPENROUTER}/rerank`;
/** How many of the best matches the model gets to see. */
export const RERANKED = 40;
// someone is waiting for the answer, and the usual order is good enough
const TIMEOUT = 4000;
const ANSWERS_KEPT = 10;
/** By then the person may have replaced the key or added credit, which nobody tells this file about. */
const REST = 5 * 60_000;
/** Asking again at once would only be refused again. */
const FINAL = [400, 401, 402, 403, 404];

/** The place of each text, 0 for the best. */
type Places = Map<string, number>;

/** One model, as the user agreed to it. Another setting gets a new one, which knows nothing of this one's trouble. */
export class Reranker {
  /** Why it isn't asked right now, written for the user. */
  problem: string | null = null;
  private askedAt = 0;
  private answers = new Map<string, Places>();
  private stopped = new AbortController();

  constructor(
    private config: RerankConfig,
    private timeout = TIMEOUT,
  ) {}

  get isResting(): boolean {
    return this.problem !== null && Date.now() - this.askedAt < REST;
  }

  /** Null when there is nothing to put in order, or when the model didn't help. */
  async places(question: string, texts: string[]): Promise<Places | null> {
    const documents = [...new Set(texts)].filter(Boolean); // copies of a note are paid for once
    if (this.isResting || documents.length < 2) return null;
    const key = JSON.stringify([question, ...[...documents].sort()]);
    const known = this.answers.get(key);
    if (known) return known;

    const results = await this.ask(question, documents);
    const places: Places = new Map();
    for (const result of results ?? []) {
      const text = typeof result?.index === "number" ? documents[result.index] : undefined;
      if (text !== undefined && !places.has(text)) places.set(text, places.size);
    }
    if (!places.size) return null;
    if (this.answers.size >= ANSWERS_KEPT) this.answers.delete(this.answers.keys().next().value!);
    this.answers.set(key, places);
    return places;
  }

  private async ask(query: string, documents: string[]): Promise<({ index?: unknown } | null)[] | null> {
    const { model, providers, allowTraining } = this.config;
    this.askedAt = Date.now();
    // sent as it is, an empty list could be read as "any company"
    if (!providers.length) {
      this.problem = `You haven't agreed to a company that may read your matches, so nothing was sent. ${USUAL}`;
      return null;
    }
    try {
      const res = await askOpenRouter(URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, query, documents, provider: { only: providers, data_collection: allowTraining ? "allow" : "deny" } }),
        signal: AbortSignal.any([AbortSignal.timeout(this.timeout), this.stopped.signal]),
      });
      const body = await res.json().catch(() => null);
      if (res.ok && Array.isArray(body?.results)) {
        this.problem = null;
        return body.results;
      }
      const own = problemIn(body);
      if (own) {
        // signing in or adding a key helps, and only then is it worth asking again
        if (["signed-out", "someone-else", "no-key", "not-set-up"].includes(own.code)) this.problem = `${own.message} ${USUAL}`;
        return null;
      }
      const status = res.ok ? Number(body?.error?.code) : res.status;
      const message = String(body?.error?.message ?? "");
      // a content filter only objects to these texts, not to the next ones
      if (FINAL.includes(status) && !/flagged|moderation/i.test(message)) this.problem = refusal(this.config, status, message);
    } catch {
      // offline, too slow or turned off: the next search tries again
    }
    return null;
  }

  /** Lets go of a request that is still out. */
  stop(): void {
    this.stopped.abort();
  }
}

const USUAL = "Matches are in the usual order.";

function refusal({ model, providers }: RerankConfig, status: number, message: string): string {
  const companies = providers.join(" or ");
  if (/data policy|data_collection|privacy/i.test(message))
    return `For ${model}, ${companies} doesn't promise not to train on your notes, so they weren't passed on. ${USUAL}`;
  const usual = "so matches are in the usual order.";
  if (status === 401) return `OpenRouter rejected your key, ${usual}`;
  if (status === 402) return `OpenRouter credit has run out, ${usual}`;
  if (status === 403 && /limit/i.test(message)) return `Your OpenRouter key has reached its spending limit, ${usual}`;
  if (status === 404) return `${model} isn't available from ${companies} right now, ${usual}`;
  return `${model} refused the request${message ? ` (${message.replace(/\.$/, "")})` : ""}, ${usual}`;
}

/** What the model gets to see of each match: the same as an embedding model does. "" when that is nothing. */
export function rerankTexts(db: Db, hits: SectionHit[]): string[] {
  const titles = new Map<string, string>();
  return hits.map(({ path, heading, text }) => {
    if (!titles.has(path)) titles.set(path, rows<[string]>(db, "select title from note where path = ?", [path])[0]?.[0] ?? "");
    return embedInput(titles.get(path)!, heading, text);
  });
}

/** The matches in the model's order. What it said nothing about follows as it was. */
export function inOrder(hits: SectionHit[], texts: string[], places: Places): SectionHit[] {
  const place = (i: number) => places.get(texts[i]) ?? places.size;
  return hits
    .map((_, i) => i)
    .sort((a, b) => place(a) - place(b))
    .map((from, to) => ({ ...hits[from], score: hits[to].score })); // a score says how high a match ended up
}
