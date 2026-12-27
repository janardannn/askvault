/**
 * Builds the in-browser agent. Everything here runs client-side: the model
 * call goes directly from the browser to OpenRouter with the user's own key,
 * and the tools read the local vault via the directory handle. No server is
 * involved, so note contents only ever reach OpenRouter — never us.
 *
 * The model is read dynamically via `getModel()`, so switching models mid-chat
 * applies to the next turn without resetting the conversation. History is
 * trimmed to the model's context window before each call and each step.
 */

import { ToolLoopAgent, stepCountIs, tool } from "ai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { z } from "zod";
import { listNotesWithMeta, readNote, searchVault } from "./vault-browser";
import {
  budgetFor,
  compactModelMessages,
  fitToBudget,
  getContextLength,
} from "./context";

const INSTRUCTIONS = `You are askvault, an assistant that helps the user FIND notes in their Obsidian vault.

The user has granted read access to exactly one folder — their vault. You can only ever see notes inside it; nothing outside exists to you.

Your job is to locate and list relevant notes based on the user's question or the ongoing conversation. You can search note contents and filenames, list notes (with each note's last-edited date and size), and read a note (which also returns its last-edited date) to confirm relevance.

Rules:
- You are strictly read-only. You cannot create, edit, append to, rename, or delete notes — you have no tools to do so.
- When you reference a note, reproduce its vault-relative path EXACTLY as the tools returned it — character for character (e.g. "Projects/roadmap.md"). Never abbreviate or reformat it (do not shorten weekday or month names, drop ordinal suffixes, or change spacing/casing); the app only turns a verbatim path into a clickable link.
- Prefer to actually search before answering. Use read_note only when you need to confirm relevance or summarize.
- For time/date/recency/size questions, call list_notes — it returns every note's path, last-edited timestamp (modifiedAt, ISO) and size (sizeKB). Reason over the filenames and timestamps yourself to answer (filter/sort by date, find the latest, etc.).
- Only the last-edited date is available, not an OS creation date. For a note created and never edited, last-edited ≈ creation; creation recorded inside a note can be found by reading it.
- Be concise. Present matches as a short list with a one-line reason each. If nothing matches, say so plainly.`;

const COMPACTED =
  "Earlier messages in this conversation were left out to fit your context window. If the user refers to something you can't see, say so.";

export interface VaultAgentOptions {
  apiKey: string;
  getModel: () => string;
  root: FileSystemDirectoryHandle;
  /** Earlier messages were left out of what the model sees. */
  onCompact?: () => void;
  /** The user's own preferences, read live so edits apply on the next turn. */
  getExtra?: () => string;
  /** False (the default) refuses providers that may train on the notes. */
  allowTraining?: () => boolean;
}

export function createVaultAgent(opts: VaultAgentOptions) {
  const { root } = opts;
  const openrouter = createOpenRouter({ apiKey: opts.apiKey, appName: "askvault" });
  const model = () =>
    openrouter(opts.getModel(), {
      provider: { data_collection: opts.allowTraining?.() ? "allow" : "deny" },
    });
  const budget = async () => budgetFor(await getContextLength(opts.getModel()));

  return new ToolLoopAgent({
    model: model(),
    instructions: INSTRUCTIONS,
    stopWhen: stepCountIs(8),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    prepareCall: async ({ options: _options, ...settings }: any) => {
      // the chat transport sends the history as `prompt`, not `messages`
      const key = Array.isArray(settings.prompt) ? "prompt" : "messages";
      const extra = opts.getExtra?.().trim();
      const instructions = [INSTRUCTIONS, extra].filter(Boolean);
      const call = { ...settings, model: model() };
      if (Array.isArray(settings[key])) {
        const fitted = compactModelMessages(settings[key], await budget());
        call[key] = fitted.messages;
        if (fitted.dropped > 0) {
          instructions.push(COMPACTED);
          opts.onCompact?.();
        }
      }
      return { ...call, instructions: instructions.join("\n\n") };
    },
    // tool results pile up inside one turn, so check again before every step
    prepareStep: async ({ messages }) => ({
      messages: fitToBudget(messages, await budget()).messages,
    }),
    tools: {
      search_vault: tool({
        description:
          "Search the vault for notes whose filename or content matches a keyword or phrase (case-insensitive). Returns matching note paths with snippet lines.",
        inputSchema: z.object({
          query: z
            .string()
            .describe("Keyword or phrase to search for across notes."),
        }),
        execute: async ({ query }) => searchVault(root, query),
      }),
      list_notes: tool({
        description:
          "List every note in the vault WITH metadata: path, last-edited timestamp (modifiedAt, ISO 8601) and size (sizeKB). Use to browse, and especially to answer recency/date/size questions (most recently edited, edited on/around a date, biggest note) by reasoning over the returned metadata.",
        inputSchema: z.object({}),
        execute: async () => listNotesWithMeta(root),
      }),
      read_note: tool({
        description:
          "Read the full contents of a single note by its vault-relative path. Also returns the note's last-edited timestamp (modifiedAt). Use to confirm relevance or summarize.",
        inputSchema: z.object({
          path: z
            .string()
            .describe("Vault-relative path, e.g. 'Projects/roadmap.md'."),
        }),
        execute: async ({ path }) => readNote(root, path),
      }),
    },
  });
}
