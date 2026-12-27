import type { MessageMeta } from "@/lib/engine/protocol";
import { count } from "./format";

export interface ChatCost {
  cost: number; // US dollars, for the answers whose cost is known
  unknown: number; // answers with no known cost
  input: number;
  output: number;
  cached: number; // the part of `input` that cost less because the provider still had it
  answers: number;
}

export const NO_COST: ChatCost = { cost: 0, unknown: 0, input: 0, output: 0, cached: 0, answers: 0 };

type Usage = MessageMeta["usage"];

/** Tokens that cost less. None for a free model, where nothing was saved. */
const reusedTokens = (usage: Usage) => (usage?.cost && usage.cached! > 0 ? Math.min(usage.cached!, usage.input) : 0);

export function chatCost(messages: { role: string; metadata?: unknown }[]): ChatCost {
  const total = { ...NO_COST };
  for (const m of messages) {
    if (m.role !== "assistant") continue;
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
export function reusedPart(usage: Usage): { text: string; title: string } | null {
  const reused = reusedTokens(usage);
  if (!usage || reused <= 0) return null;
  return {
    text: `${Math.max(1, Math.floor((reused / usage.input) * 100))}% reused`,
    title: `${count(reused)} of ${count(usage.input)} tokens were still held by the provider from the step before, and cost less.`,
  };
}
