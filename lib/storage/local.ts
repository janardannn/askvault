/** This browser's side of a sync. */

import { isCustomized, loadAgentConfig, saveAgentConfig, type AgentConfig } from "../agent-config";
import type { Report } from "../analysis/types";
import type { StoredChat } from "../chats";
import {
  CHATS_STORE,
  DELETIONS_STORE,
  editedAt,
  nextEdit,
  readState,
  REPORTS_STORE,
  STORE_FOR,
  transact,
  writeState,
  type Deletion,
  type ItemKind,
} from "../db";
import { loadPrompts, mergePrompts, savePrompts, type SavedPrompts } from "../prompts";
import { isSound, PREFERENCES_ID, PROMPTS_ID } from "./records";
import { canonical, compare, isPrompts, keyOf, withReportsOf, type SyncRecord } from "./sync";

/** `held` lists what has to stay as it is for now, here and in the copy. */
export async function readLocal(): Promise<{ records: SyncRecord[]; held: string[]; unsound: number }> {
  let chats!: IDBRequest<StoredChat[]>;
  let reports!: IDBRequest<Report[]>;
  let deletions!: IDBRequest<Deletion[]>;
  await transact([CHATS_STORE, REPORTS_STORE, DELETIONS_STORE], "readonly", (tx) => {
    chats = tx.objectStore(CHATS_STORE).getAll();
    reports = tx.objectStore(REPORTS_STORE).getAll();
    deletions = tx.objectStore(DELETIONS_STORE).getAll();
  });
  const found = new Map<string, SyncRecord>();
  const held: string[] = [];
  let unsound = 0;
  const add = (record: SyncRecord) => {
    const other = found.get(keyOf(record));
    if (!other || compare(record, other) > 0) found.set(keyOf(record), record);
  };
  const addItem = (kind: ItemKind, item: StoredChat | Report) => {
    const record: SyncRecord = { kind, id: item.id, at: editedAt(item), data: item };
    if (isSound(record)) return add(record);
    unsound++;
    held.push(keyOf(record));
  };
  for (const d of deletions.result) add({ kind: d.kind, id: d.id, at: d.at, data: null });
  for (const c of chats.result) addItem("chat", c);
  for (const r of reports.result) {
    // it changes with every note read, so it is copied once it stops
    if (r.state === "running") held.push(keyOf({ kind: "report", id: r.id }));
    else addItem("report", r);
  }
  const preferences = await readPreferences();
  if (preferences) add(preferences);
  const prompts = loadPrompts();
  if (prompts.at) add({ kind: "preferences", id: PROMPTS_ID, at: prompts.at, data: prompts });
  return { records: [...found.values()].filter((r) => !held.includes(keyOf(r))), held, unsound };
}

/** Saves what came from elsewhere, unless it changed here in the meantime. Resolves with whether it was saved. */
export async function applyLocal(record: SyncRecord): Promise<boolean> {
  if (isPrompts(record)) {
    // once more, because one may have been written since
    const now = loadPrompts();
    const both = mergePrompts(now, record.data as SavedPrompts);
    if (both.at === now.at) return false;
    savePrompts(both, { announce: false });
    return true;
  }
  if (record.kind === "preferences") {
    const now = await readPreferences();
    if (now && compare(record, now) <= 0) return false;
    saveAgentConfig(record.data as AgentConfig, { announce: false });
    await savePreferences(record.at);
    return true;
  }
  const { kind, id, at, data } = record;
  let saved = false;
  await transact([STORE_FOR[kind], DELETIONS_STORE], "readwrite", (tx) => {
    const items = tx.objectStore(STORE_FOR[kind]);
    const deletions = tx.objectStore(DELETIONS_STORE);
    const existing = items.get(id);
    const gone = deletions.get([kind, id]);
    gone.onsuccess = () => {
      const item = existing.result as StoredChat | Report | undefined;
      if (item && "state" in item && item.state === "running") return;
      const own = item && { kind, id, at: editedAt(item), data: item };
      const both = own && withReportsOf(record, own); // a reading can have been started here meanwhile
      if (both) {
        items.put(both.data);
        saved = true;
        return;
      }
      if (own && compare(record, own) <= 0) return;
      if (gone.result && compare(record, { kind, id, at: (gone.result as Deletion).at, data: null }) <= 0) return;
      if (data === null) {
        items.delete(id);
        deletions.put({ kind, id, at } satisfies Deletion);
      } else {
        items.put(data);
        deletions.delete([kind, id]);
      }
      saved = true;
    };
  });
  return saved;
}

// ---- assistant preferences --------------------------------------------------

const PREFERENCES = "preferences";
interface Seen {
  text: string;
  at: number;
}

/**
 * Preferences are saved without a time, so a change is dated when it is first
 * noticed here. Ones from before syncing are older than any copy elsewhere.
 */
async function readPreferences(): Promise<SyncRecord | null> {
  const data = loadAgentConfig();
  const text = canonical(data);
  const seen = await readState<Seen>(PREFERENCES);
  let at = seen?.at ?? 0;
  if (seen ? seen.text !== text : isCustomized(data)) {
    at = seen ? nextEdit(seen.at) : 1;
    await writeState(PREFERENCES, { text, at } satisfies Seen);
  }
  return at ? { kind: "preferences", id: PREFERENCES_ID, at, data } : null;
}

async function savePreferences(at: number) {
  await writeState(PREFERENCES, { text: canonical(loadAgentConfig()), at } satisfies Seen);
}
