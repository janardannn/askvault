/** How long a model thinks before it answers. Every model has its own levels, or none. */

import { findModel, labelFor } from "./catalog";
import { EFFORTS, isEffort, type Effort } from "./models";

/** "usual" sends nothing, so the model does what it does by itself. */
export type EffortChoice = "usual" | Effort;

export const EFFORT_NAMES: Record<EffortChoice, string> = {
  usual: "Model decides",
  none: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

/** A saved choice, or null when it is missing or not one that this version knows. */
export const asChoice = (value: unknown): EffortChoice | null => (value === "usual" || isEffort(value) ? value : null);

const NONE: Effort[] = [];
export const levelsOf = (model: string): Effort[] => findModel(model)?.efforts ?? NONE;

/**
 * The level to ask a model for, or null to ask for none. A choice can be older
 * than the model, or made for all models, so the closest level the model has is used.
 */
export function effortFor(model: string, choice: EffortChoice): Effort | null {
  const levels = levelsOf(model);
  if (choice === "usual" || !levels.length) return null;
  if (levels.includes(choice)) return choice;
  const place = EFFORTS.indexOf(choice);
  // someone who wants thinking doesn't want it off
  const near = levels.filter((e) => e !== "none").map((e) => ({ e, off: Math.abs(EFFORTS.indexOf(e) - place) }));
  return near.reduce((a, b) => (b.off < a.off ? b : a)).e; // the cheaper of two that are as close
}

/** For work behind the chats that needs no thinking: the least a model can do. Undefined asks for none. */
export const leastEffort = (model: string): Effort | undefined => (["none", "minimal", "low"] as const).find((e) => levelsOf(model).includes(e));

/** What a choice means for one model. */
export function effortText(model: string, choice: EffortChoice): string {
  const name = labelFor(model);
  const known = findModel(model);
  if (!known) return "";
  const effort = effortFor(model, choice);
  if (!known.efforts?.length) return `${name} has no levels to choose from, so this changes nothing there. It counts in chats with a model that has them.`;
  if (!effort) return `${name} decides by itself${known.usualEffort ? `. Its usual level is ${EFFORT_NAMES[known.usualEffort]}` : ""}.`;
  if (effort !== choice)
    return choice === "none"
      ? `${name} can’t stop thinking altogether, so it uses ${EFFORT_NAMES[effort]}, its lowest level.`
      : `${name} doesn’t have ${EFFORT_NAMES[choice]}, so it uses ${EFFORT_NAMES[effort]}, its closest level.`;
  return effort === "none" ? `${name} answers without thinking first.` : `${name} uses ${EFFORT_NAMES[effort]}.`;
}
