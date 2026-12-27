import { holderOf } from "@/lib/caching";
import { findModel, labelFor } from "@/lib/catalog";
import type { Reuse } from "@/lib/settings";

// what OpenRouter's guide to prompt caching says about each company
const HELD: Record<"claude" | "openai" | "qwen", Record<"short" | "long", string>> = {
  claude: {
    short: "holds it for 5 minutes. Storing text costs 25% more than sending it, once.",
    long: "holds it for 1 hour. Storing text costs twice as much as sending it, once. Worth it when you pause between questions.",
  },
  openai: {
    short: "holds it for at least 30 minutes. Storing text costs 25% more than sending it, once.",
    long: "holds it for at least 12 hours. Storing text costs 2.5 times as much as sending it, once. Worth it when you come back to a chat later.",
  },
  qwen: {
    short: "holds it for 5 minutes, and charges for storing it.",
    long: "holds it for 5 minutes, and charges for storing it. It has no longer option.",
  },
};

/** What the choice means for the model that answers. */
export function reuseText(model: string, reuse: Reuse): string {
  const name = labelFor(model);
  if (findModel(model)?.free) return `${name} is free, so there is nothing to save.`;
  const holder = holderOf(model);
  if (!holder) return `${name} decides by itself whether it holds text, and for how long. askvault can't change that.`;
  if (reuse === "off") return `${name} is told not to hold it, so every step is paid in full.`;
  return `${name} ${HELD[holder][reuse]}`;
}
