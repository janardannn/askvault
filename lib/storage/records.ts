/** Checks everything that comes back from a folder or database before it is used. */

import { z } from "zod";
import { attachedSchema } from "../attach/schema";
import { ATTACHED } from "../attach/types";
import type { StoredChat } from "../chats";
import { editedAt } from "../db";
import { THOROUGH } from "../thorough";
import type { SyncRecord } from "./sync";

/** Ids become file names, so nothing that could mean another folder is accepted. */
export const safeId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const time = z.number().min(0).max(8.64e15); // the last moment a Date can hold

const text = z.string();
const number = z.number();

const filters = z.looseObject({
  folder: text.optional(),
  tags: z.array(text).optional(),
  after: text.optional(),
  before: text.optional(),
});

const scope = z.discriminatedUnion("kind", [
  z.looseObject({ kind: z.literal("filters"), filters }),
  z.looseObject({ kind: z.literal("relevant"), filters: filters.optional() }),
  z.looseObject({ kind: z.literal("notes"), paths: z.array(text) }),
]);

// ---- parts of a message -----------------------------------------------------

/** One place a tool found. Only its path is always there. */
const place = (rest: z.ZodRawShape = {}) => z.looseObject({ path: text, ...rest });
const other = z.unknown().refine((v) => !Array.isArray(v));

/** What each tool returns, now and in earlier versions, as far as showing it needs. */
const OUTPUTS: Record<string, z.ZodType> = {
  search_notes: z.union([
    z.array(place({ heading: text, startLine: number, endLine: number, text, via: z.array(z.enum(["keyword", "meaning"])).nullish() })),
    other,
  ]),
  search_vault: z.union([z.array(place({ matches: z.array(z.looseObject({ line: number, text })).nullish() })), other]),
  find_exact: z.looseObject({ matches: number, notes: number, hits: z.array(place({ line: number, text })) }),
  list_notes: z.union([z.array(z.union([text, place()])), z.looseObject({ total: number, notes: z.array(place()) })]),
  read_note: place({ page: number.optional(), pages: number.optional() }),
  related_notes: z.union([z.array(place({ why: text })), other]),
  search_web: z.looseObject({ searched: text, pages: z.array(z.looseObject({ title: text, url: text, text })), summary: text.nullish() }),
};

const input = z.looseObject({ path: text.nullish(), tags: z.array(text).nullish() }).nullish();
const step = (name: string) =>
  z.looseObject({ toolCallId: text, state: text, input, output: (OUTPUTS[name] ?? z.unknown()).nullish(), errorText: text.nullish() });
const words = z.looseObject({ text });
const anything = z.looseObject({});

const TOOL = "tool-";
const paths = z.array(text).optional();
const partKinds = new Map<string, z.ZodType>([
  ["text", words],
  ["reasoning", words],
  [ATTACHED, z.looseObject({ data: attachedSchema })],
  [THOROUGH, z.looseObject({ data: z.looseObject({ scope, linked: paths, on: paths, off: paths, limits: filters.optional(), report: safeId.optional() }) })],
  ...Object.keys(OUTPUTS).map((name): [string, z.ZodType] => [TOOL + name, step(name)]),
]);
const kindOf = (type: string) => partKinds.get(type) ?? (type.startsWith(TOOL) ? step("") : anything);
const part = z.looseObject({ type: text }).refine((p) => kindOf(p.type).safeParse(p).success);

// ---- chats and reports ------------------------------------------------------

/** What a thorough question links to: notes, and what stands for some. */
const linked = z.looseObject({
  key: text,
  token: text.optional(),
  link: z.discriminatedUnion("kind", [
    z.looseObject({ kind: z.literal("note"), path: text, heading: text.optional(), block: text.optional(), more: z.boolean().optional() }),
    z.looseObject({ kind: z.literal("lines"), path: text, startLine: number, endLine: number, text }),
    z.looseObject({ kind: z.literal("folder"), folder: text }),
    z.looseObject({ kind: z.literal("tag"), tag: text }),
    z.looseObject({ kind: z.literal("dates"), label: text, after: text.optional(), before: text.optional() }),
  ]),
});

const metadata = z.looseObject({
  createdAt: text.nullish(),
  model: text.nullish(),
  vaultId: text.nullish(),
  usage: z
    .looseObject({
      input: number,
      output: number,
      cost: number.nullish(),
      cached: number.optional(),
      web: number.optional(),
      sent: z.looseObject({ tokens: number, cost: number.nullish() }).optional(),
      requests: number.optional(),
      inputCost: number.nullish(),
      webCost: number.optional(),
    })
    .nullish(),
  estimate: z.looseObject({ tokens: number, cost: number.nullish() }).nullish(),
  lost: z.looseObject({ tokens: number, cost: number }).nullish(),
  filters: filters.nullish(),
  only: z.boolean().nullish(),
  format: text.nullish(),
  web: z.boolean().nullish(),
  effort: text.nullish(),
  cut: text.nullish(),
  thorough: z.boolean().nullish(),
  links: z.array(linked).nullish(),
});

const chat = z.looseObject({
  id: safeId,
  title: text,
  model: text,
  vaultLabel: text,
  createdAt: time,
  updatedAt: time,
  editedAt: time.optional(),
  messages: z.array(
    z.looseObject({
      id: text,
      // askvault never saves a "system" message, and one from elsewhere would be instructions for the model
      role: z.enum(["user", "assistant"]),
      metadata: metadata.nullish(),
      parts: z.array(part),
    }),
  ),
  events: z
    .array(
      z.looseObject({
        id: text,
        kind: z.enum(["model", "compact", "error"]),
        afterId: text.nullable(),
        label: text.optional(),
        reason: text.optional(),
        detail: text.optional(),
        model: text.optional(),
        settings: z.enum(["key", "models"]).optional(),
      }),
    )
    .optional(),
  pinned: z.boolean().optional(),
  titleCustom: z.boolean().optional(),
  pref: text.optional(),
  effort: text.optional(),
  choseAt: time.optional(),
});

const report = z.looseObject({
  id: safeId,
  title: text,
  question: text,
  scope,
  model: text,
  vaultId: text,
  vaultLabel: text,
  state: z.enum(["paused", "over-budget", "done", "failed"]), // never copied while running
  notes: z.array(
    z.looseObject({
      path: text,
      hash: text,
      status: z.enum(["waiting", "read", "failed"]),
      error: text.optional(),
      findings: z.array(z.looseObject({ path: text, claim: text, quote: text, line: number })),
      dropped: number.optional(),
    }),
  ),
  unsure: z.array(text).optional(),
  unchecked: text.optional(),
  leftOut: number.optional(),
  droppedQuotes: number,
  markdown: text,
  written: z.looseObject({ first: time, last: time }).optional(),
  estimatedCost: number.nullable(),
  cost: number,
  error: text.optional(),
  createdAt: time,
  updatedAt: time,
});

const preferences = z.strictObject({ presets: z.array(text), custom: text });

/** Strict, so that what a later version adds is left alone and not lost. */
const prompts = z.strictObject({
  at: time,
  own: z.array(z.strictObject({ id: safeId, name: text, text, place: number, at: time })),
  removed: z.array(z.strictObject({ id: safeId, at: time })),
  hidden: z.array(text),
  hiddenAt: time,
});

export const deletion = z.object({ kind: z.enum(["chat", "report"]), id: safeId, at: time });

/** The two records of the kind "preferences". Versions before prompts only know the first, and leave the other as it is. */
export const PREFERENCES_ID = "assistant";
export const PROMPTS_ID = "prompts";

/** The chat, untouched, or null when showing it or asking on from it could fail. */
export const checkChat = (value: unknown): StoredChat | null => (chat.safeParse(value).success ? (value as StoredChat) : null);

/** The record behind some contents, or null when they aren't what they should be. */
export function toRecord(kind: "chat" | "report", id: string, data: unknown): SyncRecord | null {
  const checked = (kind === "chat" ? chat : report).safeParse(data);
  if (!checked.success || checked.data.id !== id) return null;
  return { kind, id, at: editedAt(checked.data), data };
}

export function isSound({ kind, id, at, data }: SyncRecord): boolean {
  if (kind === "preferences" && id === PROMPTS_ID) {
    const checked = prompts.safeParse(data);
    return checked.success && checked.data.at === at;
  }
  if (kind === "preferences") return id === PREFERENCES_ID && preferences.safeParse(data).success;
  if (data === null) return deletion.safeParse({ kind, id, at }).success;
  return toRecord(kind, id, data)?.at === at;
}
