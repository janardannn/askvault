/** Who learns: the model that was chosen for it. Otherwise a small, cheap one, or the chat's own when that is a free one. */

import { openRouterAsk } from "../analysis/ask";
import { AUTO_FREE, findModel, labelFor, resolveModel } from "../catalog";
import { getSettings, type Settings } from "../settings";
import { smallModels } from "../title";
import type { Teacher } from "./teach";

const ask = openRouterAsk({ allowTraining: () => getSettings().allowTraining });

/** A chosen model is never swapped for another: nobody agreed to what that one costs, or to the company behind it. */
export function teacherModel(chatModel: string): string {
  const chosen = getSettings().memory.model;
  return chosen ? resolveModel(chosen) : (smallModels(chatModel)[0] ?? chatModel);
}
export const teacherFor = (signal: AbortSignal, chatModel: string): Teacher => ({ ask, signal, model: teacherModel(chatModel) });

/** For sentences about who reads what. */
export function teacherName({ memory: { model } }: Settings): string {
  if (!model) return "a small model";
  const id = resolveModel(model);
  return id === AUTO_FREE ? "the best free model" : labelFor(id);
}

/** Free models allow only so many requests a day, so learning has to be careful with them. */
export const isFree = (model: string): boolean => !!findModel(model)?.free;

export const learnsFromOpened = ({ memory }: Settings): boolean => memory.learn && memory.notes !== false;

/** When it reads, for the switches in the settings. A free model waits, so that a chat takes one request and not many. */
export const whenItReads = (settings: Settings, model: string) =>
  isFree(model)
    ? { chat: `Once a chat has been quiet for a minute, ${teacherName(settings)} reads your questions and the answers.`, opened: `When an answer is there, ${teacherName(settings)} also reads the notes that were opened for it.` }
    : { chat: `As soon as an answer is there, ${teacherName(settings)} reads your question and the answer.`, opened: `While an answer is written, ${teacherName(settings)} already reads the notes that were opened for it.` };

/** What goes to it and when, for every place where somebody says yes or no to that. */
export const whatItReads = (settings: Settings): string =>
  learnsFromOpened(settings)
    ? `With every answer, ${teacherName(settings)} reads your question, the answer and the notes that were opened for it, to learn from them, with your key.`
    : `After every answer, ${teacherName(settings)} reads your question and the answer to learn from them, with your key.`;

/** The instructions, which go along every time. */
const AROUND = 1_100; // tokens
const ANSWER = 700; // tokens, on average

/** What it costs to learn from this many tokens, sent in so many requests. Null when the price isn't known. */
export function learningCost(model: string, tokens: number, requests = 1): number | null {
  const known = findModel(model);
  return known ? ((tokens + requests * AROUND) * known.inCost + requests * ANSWER * known.outCost) / 1e6 : null;
}
