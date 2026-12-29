import type { UIMessage } from "ai";
import type { QuestionMeta } from "@/lib/attach/types";
import type { MessageMeta } from "@/lib/engine/protocol";
import { thoroughIn, type FindReport } from "@/lib/thorough";
import type { Report } from "@/lib/analysis/types";
import { count, money, plural } from "./format";

export interface ChatCost {
  cost: number; // US dollars, for the answers whose cost is known
  unknown: number; // answers and reports with no known cost
  input: number;
  output: number;
  cached: number; // the part of `input` that cost less because the provider still had it
  answers: number;
  reports: number; // their tokens aren't kept, so they aren't in `input` and `output`
}

export const NO_COST: ChatCost = { cost: 0, unknown: 0, input: 0, output: 0, cached: 0, answers: 0, reports: 0 };

type Usage = MessageMeta["usage"];

/** Tokens that cost less. None for a free model, where nothing was saved. */
const reusedTokens = (usage: Usage) => (usage?.cost && usage.cached! > 0 ? Math.min(usage.cached!, usage.input) : 0);

/** For a finished report. */
export const costOf = ({ cost, estimatedCost }: Report): string => (cost ? money(cost) : estimatedCost === null ? "cost unknown" : "free");

/** A report counts with what it has cost up to now, and not before its reading starts. */
export function chatCost(messages: { role: string; metadata?: unknown; parts?: UIMessage["parts"] }[], find?: FindReport): ChatCost {
  const total = { ...NO_COST };
  for (const m of messages) {
    if (m.role !== "assistant") {
      const lost = (m.metadata as Partial<QuestionMeta> | undefined)?.lost;
      total.cost += lost?.cost ?? 0;
      total.input += lost?.tokens ?? 0;
      continue;
    }
    const thorough = thoroughIn({ parts: m.parts ?? [] });
    if (thorough) {
      if (!thorough.report) continue;
      const report = find?.(thorough.report);
      total.reports++;
      total.cost += report?.cost ?? 0;
      // it was paid for even when it is gone. And a run counts its cost by the price of the model, which isn't always known
      if (!report || (report.estimatedCost === null && !report.cost)) total.unknown++;
      continue;
    }
    const usage = (m.metadata as MessageMeta | undefined)?.usage;
    total.answers++;
    total.input += usage?.input ?? 0;
    total.output += usage?.output ?? 0;
    total.cached += reusedTokens(usage);
    if (typeof usage?.cost === "number") total.cost += usage.cost;
    else total.unknown++;
  }
  return total;
}

/** "62% reused", and what that means, or null when nothing was saved. */
export function reusedPart(usage: Usage, prices = true): { text: string; title: string } | null {
  const reused = reusedTokens(usage);
  if (!usage || reused <= 0) return null;
  return {
    text: `${Math.max(1, Math.floor((reused / usage.input) * 100))}% reused`,
    title: `${count(reused)} of ${count(usage.input)} tokens were still held by the provider from the step before${prices ? ", and cost less" : ""}.`,
  };
}

export interface CostRow {
  name: string;
  tokens: number | null;
  /** null when it can't be told apart from the rest. */
  cost: number | null;
}

/** What one question cost, in parts that add up to what was charged. Empty for answers from before the parts were kept. */
export function costRows(usage: Usage, lost?: QuestionMeta["lost"]): CostRow[] {
  const rows: CostRow[] = [];
  if (usage?.sent) {
    const { sent, input, output, cost, inputCost = null, webCost = 0, web = 0, requests = 1 } = usage;
    const again = requests - 1;
    const both = inputCost !== null && sent.cost !== null;
    rows.push({ name: "Sending your question, with everything that goes along", tokens: sent.tokens, cost: sent.cost });
    if (again > 0) rows.push({ name: `Sending it again ${again === 1 ? "once" : again === 2 ? "twice" : `${count(again)} times`}, with what was looked up`, tokens: input - sent.tokens, cost: both ? Math.max(0, inputCost - sent.cost!) : null });
    rows.push({ name: "Writing the answer, thinking included", tokens: output, cost: cost !== null && inputCost !== null ? Math.max(0, cost - webCost - inputCost) : null });
    if (web > 0) rows.push({ name: plural(web, "web search", "web searches"), tokens: null, cost: webCost });
  }
  if (lost) rows.push({ name: "Tries that ended without an answer", tokens: lost.tokens, cost: lost.cost });
  return rows;
}
