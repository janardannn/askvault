/** Two things the assistant can do for the conversation itself: suggest that all relevant notes are read, and ask back. */

import { tool, type ModelMessage, type StopCondition, type ToolSet } from "ai";
import { z } from "zod";
import { Patience } from "./engine/first-reading";
import { filterInputs, narrow } from "./engine/tools";
import type { Engine, Filters } from "./engine/protocol";

export interface Helps {
  /** Suggest Thorough with a card. */
  suggest: boolean;
  /** Ask a short question back. */
  askBack: boolean;
}

/** Below this the assistant can read them by itself. */
const FEW_NOTES = 6;

const DEEPER = "- You see the best matches, not the whole vault. When a question needs every note, such as how something changed over the years or a list of every decision, answer from what you found and say that it may be incomplete";
export const SUGGEST_BY_WORD = `${DEEPER}, and suggest Thorough, the button beside the message box, which reads every relevant note.`;
export const SUGGEST_BY_CARD = `${DEEPER}. Then call suggest_thorough, once and last. It shows the user a card for reading every relevant note, and nothing is read or paid for before they agree. Don't describe the card or ask whether they want it.`;
export const ASK_BACK =
  "- When a question can mean clearly different things that lead to different answers, and a search didn't settle which, call ask_back with one short question and 2 to 4 short answers. It ends your turn. Never ask what you can find out yourself, never ask for permission, and answer straight away when one meaning is much more likely.";

export type Suggested = { shown: true; notes: number; filters: Filters } | { shown: false; why: string };
export type AskedBack = { asked: true } | { asked: false; why: string };

const said = z.string().trim().min(1);

export const suggestInput = z.object({
  question: said.max(600).describe("The question to answer from all the notes, complete on its own, in the user's language."),
  why: said.max(300).describe("One short sentence for the user on what this would add, in their language."),
  ...filterInputs,
});
export const askInput = z.object({
  question: said.max(300).describe("One short question, in the user's language."),
  choices: z.array(said.max(120)).min(2).max(4).describe("Short answers to choose from, each a different meaning."),
});

export function chatTools(engine: Engine, getFilters: () => Filters, onlyLinked: () => boolean, patience = new Patience(engine)) {
  return {
    suggest_thorough: tool({
      description: "Show the user a card that offers to read every relevant note in full and write a report. For questions that a search can't answer completely.",
      inputSchema: suggestInput,
      execute: async ({ question: _q, why: _w, ...asked }, { abortSignal }): Promise<Suggested> => {
        if (onlyLinked()) return { shown: false, why: "The user wants an answer from what they linked, and nothing else." };
        const unread = await patience.wait(abortSignal);
        if (unread) return { shown: false, why: `${unread} No card was shown, since it isn't known yet how many notes it would be about.` };
        const filters = narrow(getFilters(), asked);
        const notes = filters ? (await engine.listNotes({ ...filters, limit: 1 })).total : 0;
        if (!filters || notes < FEW_NOTES) return { shown: false, why: `There are only ${notes} notes in there. Read them yourself with read_note.` };
        return { shown: true, notes, filters };
      },
    }),
    ask_back: tool({
      description: "Ask the user one short question with a few answers to choose from, when their question is unclear in a way that matters. Ends your turn.",
      inputSchema: askInput,
      execute: async (_input, { messages }): Promise<AskedBack> =>
        askedJustNow(messages) ? { asked: false, why: "You asked back just before this. Answer now with the most likely meaning, and say which one you took." } : { asked: true },
    }),
  };
}

/** Whether the answer before the latest question was a question itself. */
function askedJustNow(messages: ModelMessage[]): boolean {
  const roles = messages.map((m) => m.role);
  const now = roles.lastIndexOf("user");
  const before = messages.slice(roles.lastIndexOf("user", now - 1) + 1, Math.max(now, 0));
  return now > 0 && before.some((m) => m.role === "tool" && m.content.some((p) => p.type === "tool-result" && p.toolName === "ask_back" && (p.output as { value?: AskedBack }).value?.asked === true));
}

/** The answer is over once the assistant has asked back. */
export const hasAsked: StopCondition<ToolSet> = ({ steps }) => !!steps.at(-1)?.toolResults.some((r) => r.toolName === "ask_back" && (r.output as AskedBack | undefined)?.asked === true);

// ---- what the chat shows of them ------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any */

export const isForChat = (part: any): boolean => part?.type === "tool-suggest_thorough" || part?.type === "tool-ask_back";

const suggestedSchema = z.object({
  type: z.literal("tool-suggest_thorough"),
  state: z.literal("output-available"),
  input: suggestInput.pick({ question: true, why: true }),
  output: z.object({
    shown: z.literal(true),
    notes: z.number(),
    filters: z.object({ folder: z.string().optional(), tags: z.array(z.string()).optional(), after: z.string().optional(), before: z.string().optional() }),
  }),
});
const askedSchema = z.object({ type: z.literal("tool-ask_back"), state: z.literal("output-available"), input: askInput, output: z.object({ asked: z.literal(true) }) });

export interface Suggestion {
  question: string;
  why: string;
  notes: number;
  filters: Filters;
}
/** A saved chat can hold anything, so only what is complete is shown. */
export function suggestionIn(parts: readonly unknown[]): Suggestion | null {
  for (const part of parts) {
    const { data } = suggestedSchema.safeParse(part);
    if (data) return { ...data.input, notes: data.output.notes, filters: data.output.filters };
  }
  return null;
}
export function askedBackIn(parts: readonly unknown[]): { question: string; choices: string[] } | null {
  for (const part of parts) {
    const { data } = askedSchema.safeParse(part);
    if (data) return { question: data.input.question, choices: [...new Set(data.input.choices)] };
  }
  return null;
}
