/** Checks everything that comes back from a folder or database before it is used. */

import { z } from "zod";
import { editedAt } from "../db";
import type { SyncRecord } from "./sync";

/** Ids become file names, so nothing that could mean another folder is accepted. */
export const safeId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const time = z.number().min(0).max(8.64e15); // the last moment a Date can hold

const chat = z.looseObject({
  id: safeId,
  title: z.string(),
  model: z.string(),
  vaultLabel: z.string(),
  createdAt: time,
  updatedAt: time,
  editedAt: time.optional(),
  messages: z.array(
    z.looseObject({
      id: z.string(),
      role: z.enum(["user", "assistant", "system"]),
      parts: z.array(z.looseObject({ type: z.string() })),
    }),
  ),
  events: z
    .array(z.looseObject({ id: z.string(), kind: z.enum(["model", "compact", "error"]), afterId: z.string().nullable() }))
    .optional(),
  pinned: z.boolean().optional(),
  titleCustom: z.boolean().optional(),
});

const filters = z.looseObject({
  folder: z.string().optional(),
  tags: z.array(z.string()).optional(),
  after: z.string().optional(),
  before: z.string().optional(),
});

const report = z.looseObject({
  id: safeId,
  title: z.string(),
  question: z.string(),
  scope: z.discriminatedUnion("kind", [
    z.looseObject({ kind: z.literal("filters"), filters }),
    z.looseObject({ kind: z.literal("relevant"), filters: filters.optional() }),
    z.looseObject({ kind: z.literal("notes"), paths: z.array(z.string()) }),
  ]),
  model: z.string(),
  vaultId: z.string(),
  vaultLabel: z.string(),
  state: z.enum(["paused", "over-budget", "done", "failed"]), // never copied while running
  notes: z.array(
    z.looseObject({
      path: z.string(),
      hash: z.string(),
      status: z.enum(["waiting", "read", "failed"]),
      error: z.string().optional(),
      findings: z.array(z.looseObject({ path: z.string(), claim: z.string(), quote: z.string(), line: z.number() })),
    }),
  ),
  droppedQuotes: z.number(),
  markdown: z.string(),
  estimatedCost: z.number().nullable(),
  cost: z.number(),
  error: z.string().optional(),
  createdAt: time,
  updatedAt: time,
});

const preferences = z.strictObject({ presets: z.array(z.string()), custom: z.string() });

export const deletion = z.object({ kind: z.enum(["chat", "report"]), id: safeId, at: time });

export const PREFERENCES_ID = "assistant";

/** The record behind some contents, or null when they aren't what they should be. */
export function toRecord(kind: "chat" | "report", id: string, data: unknown): SyncRecord | null {
  const checked = (kind === "chat" ? chat : report).safeParse(data);
  if (!checked.success || checked.data.id !== id) return null;
  return { kind, id, at: editedAt(checked.data), data };
}

export function isSound({ kind, id, at, data }: SyncRecord): boolean {
  if (kind === "preferences") return id === PREFERENCES_ID && preferences.safeParse(data).success;
  if (data === null) return deletion.safeParse({ kind, id, at }).success;
  return toRecord(kind, id, data)?.at === at;
}
