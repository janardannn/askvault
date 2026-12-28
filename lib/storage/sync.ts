/** Decides what has to move between this browser and a copy elsewhere. No reading or writing here. */

import type { ItemKind } from "../db";
import type { StoredChat } from "../chats";
import { mergePrompts, type SavedPrompts } from "../prompts";
import { keepReports, thoroughIn } from "../thorough";
import { PROMPTS_ID } from "./records";

export interface SyncRecord {
  kind: ItemKind | "preferences";
  id: string;
  at: number; // when it was last edited, or deleted
  data: unknown; // null when deleted
}

/** Somewhere records are copied to. */
export interface Mirror {
  /** Whether it takes this record. */
  holds(record: SyncRecord): boolean;
  /**
   * `local` lets it leave out contents that can't matter, because this browser
   * has something newer. `unreadable` lists records to leave exactly as they are,
   * and `forged` the ones someone else marked as deleted.
   */
  read(local: SyncRecord[]): Promise<{ records: SyncRecord[]; unreadable: string[]; forged?: string[] }>;
  /** Resolves with the records that couldn't be saved. */
  write(records: SyncRecord[]): Promise<string[]>;
}

export const keyOf = (r: Pick<SyncRecord, "kind" | "id">) => `${r.kind}/${r.id}`;

/** The person's own prompts. They are all in one record, so two versions are put together: one replacing the other would lose what someone wrote. */
export const isPrompts = ({ kind, id }: Pick<SyncRecord, "kind" | "id">) => kind === "preferences" && id === PROMPTS_ID;

/** Whether an older version elsewhere can still have something that this one needs: a prompt, or the report of a plan. */
export const needsOlder = (record: SyncRecord): boolean =>
  isPrompts(record) || (record.kind === "chat" && !!(record.data as StoredChat | null)?.messages?.some((m) => thoroughIn(m) && !thoroughIn(m)!.report));

/** JSON that is the same for equal contents, whatever order the fields are in. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
      : v,
  );
}

/**
 * Which of two versions wins: the later one, then a deletion, then whichever
 * sorts last. Every device decides the same way, so they all end up the same.
 */
export function compare(a: SyncRecord, b: SyncRecord): number {
  if (a.at !== b.at) return a.at - b.at;
  if (a.data === null || b.data === null) return Number(a.data === null) - Number(b.data === null);
  const [x, y] = [canonical(a.data), canonical(b.data)];
  return x === y ? 0 : x > y ? 1 : -1;
}

export function syncRecords(
  local: SyncRecord[],
  mirror: SyncRecord[],
): { toLocal: SyncRecord[]; toMirror: SyncRecord[] } {
  const mine = byKey(local);
  const theirs = byKey(mirror);
  const toLocal: SyncRecord[] = [];
  const toMirror: SyncRecord[] = [];
  for (const key of new Set([...mine.keys(), ...theirs.keys()])) {
    const [a, b] = [mine.get(key), theirs.get(key)];
    try {
      if (a?.data && b?.data && isPrompts(a)) {
        const data = mergePrompts(a.data as SavedPrompts, b.data as SavedPrompts);
        const both = { ...a, at: data.at, data };
        if (both.at !== a.at) toLocal.push(both);
        if (both.at !== b.at) toMirror.push(both);
        continue;
      }
      const started = a && b && withReportsOf(a, b);
      if (started) {
        toLocal.push(started);
        toMirror.push(started);
        continue;
      }
      const order = !a ? -1 : !b ? 1 : compare(a, b);
      if (order < 0) toLocal.push(b!);
      if (order > 0) toMirror.push(a!);
    } catch {
      /* contents that can't be compared are left alone */
    }
  }
  return { toLocal, toMirror };
}

/** The later of two versions of a chat, when only the earlier one knows of a reading that was started. Null when either one will do. The same on every device. */
export function withReportsOf(a: SyncRecord, b: SyncRecord): SyncRecord | null {
  const [newer, older] = compare(a, b) > 0 ? [a, b] : [b, a];
  const [chat, before] = [newer.data as StoredChat | null, older.data as StoredChat | null];
  if (newer.kind !== "chat" || !Array.isArray(chat?.messages) || !Array.isArray(before?.messages)) return null;
  const messages = keepReports(chat.messages, before.messages);
  const at = newer.at + 1;
  return messages === chat.messages ? null : { ...newer, at, data: { ...chat, messages, editedAt: at } };
}

function byKey(records: SyncRecord[]): Map<string, SyncRecord> {
  const sound = records.filter((r) => typeof r?.id === "string" && Number.isFinite(r.at) && r.data !== undefined);
  return new Map(sound.map((r) => [keyOf(r), r]));
}
