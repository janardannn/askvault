import type { MessageMeta } from "@/lib/engine/protocol";

export interface ChatCost {
  cost: number; // US dollars, for the answers whose cost is known
  unknown: number; // answers with no known cost
  input: number;
  output: number;
  answers: number;
}

export const NO_COST: ChatCost = { cost: 0, unknown: 0, input: 0, output: 0, answers: 0 };

export function chatCost(messages: { role: string; metadata?: unknown }[]): ChatCost {
  const total = { ...NO_COST };
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    const usage = (m.metadata as MessageMeta | undefined)?.usage;
    total.answers++;
    total.input += usage?.input ?? 0;
    total.output += usage?.output ?? 0;
    if (typeof usage?.cost === "number") total.cost += usage.cost;
    else total.unknown++;
  }
  return total;
}
