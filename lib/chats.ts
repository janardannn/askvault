/** Persisted conversations — stored locally in IndexedDB, never server-side. */

import type { UIMessage } from "ai";
import {
  CHATS_STORE,
  deleteItem,
  editedAt,
  getDeletion,
  nextEdit,
  putItem,
  transact,
} from "./db";

export interface MetaEvt {
  id: string;
  kind: "model" | "compact" | "error";
  label?: string;
  reason?: string; // for error events — clean human message
  detail?: string; // for error events — raw error (shown on "show details")
  model?: string; // for error events
  afterId: string | null;
}

export interface StoredChat {
  id: string;
  title: string;
  model: string;
  vaultLabel: string;
  createdAt: number;
  updatedAt: number;
  editedAt?: number; // last rename, pin or restore, which don't move it in the list
  messages: UIMessage[];
  events?: MetaEvt[];
  pinned?: boolean;
  titleCustom?: boolean; // user renamed it — don't auto-overwrite
}

export function newChatId(): string {
  return crypto.randomUUID();
}

/** First user message → a short title. */
export function deriveTitle(messages: UIMessage[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  if (!firstUser) return "New chat";
  const text = firstUser.parts
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((p: any) => (p.type === "text" ? p.text : ""))
    .join(" ")
    .trim();
  if (!text) return "New chat";
  return text.length > 60 ? text.slice(0, 60) + "…" : text;
}

export async function listChats(): Promise<StoredChat[]> {
  const all = await transact<StoredChat[]>([CHATS_STORE], "readonly", (tx) =>
    tx.objectStore(CHATS_STORE).getAll(),
  );
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getChat(id: string): Promise<StoredChat | null> {
  const chat = await transact<StoredChat | undefined>([CHATS_STORE], "readonly", (tx) =>
    tx.objectStore(CHATS_STORE).get(id),
  );
  return chat ?? null;
}

export function putChat(chat: StoredChat): Promise<void> {
  return putItem("chat", chat);
}

export function deleteChat(id: string): Promise<void> {
  return deleteItem("chat", id);
}

const time = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

/** Import chats from an export file, merging by id. Returns how many imported. */
export async function importChats(raw: unknown): Promise<number> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const arr: any[] = Array.isArray(raw)
    ? raw
    : // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ((raw as any)?.chats ?? []);
  let n = 0;
  for (const c of arr) {
    if (!c || typeof c.id !== "string" || !Array.isArray(c.messages)) continue;
    const incomingUpdatedAt = time(c.updatedAt, Date.now());
    let edited = time(c.editedAt, 0);
    const incomingEdit = Math.max(incomingUpdatedAt, edited);
    // merge by id, last-write-wins: don't clobber a newer local chat with an older import
    const existing = await getChat(c.id);
    if (existing && editedAt(existing) >= incomingEdit) continue;
    // importing a chat that was deleted since is a request to have it back
    const gone = await getDeletion("chat", c.id);
    if (gone && gone.at >= incomingEdit) edited = nextEdit(gone.at);
    await putChat({
      id: c.id,
      title: c.title ?? deriveTitle(c.messages),
      model: c.model ?? "",
      vaultLabel: c.vaultLabel ?? "imported",
      createdAt: time(c.createdAt, incomingUpdatedAt),
      updatedAt: incomingUpdatedAt,
      ...(edited ? { editedAt: edited } : {}),
      messages: c.messages,
      events: Array.isArray(c.events) ? c.events : [],
      pinned: !!c.pinned,
      titleCustom: !!c.titleCustom,
    });
    n++;
  }
  return n;
}

/**
 * Save a turn's messages, preserving the original createdAt and refreshing
 * updatedAt + title. Skips empty conversations.
 */
export async function saveTurn(params: {
  id: string;
  messages: UIMessage[];
  model: string;
  vaultLabel: string;
  events?: MetaEvt[];
}): Promise<void> {
  // never persist empty-parts stubs — they fail validateUIMessages on reload
  const messages = params.messages.filter(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (m: any) => Array.isArray(m?.parts) && m.parts.length > 0,
  );
  if (messages.length === 0) return;
  const existing = await getChat(params.id);
  const gone = await getDeletion("chat", params.id);
  const now = nextEdit(existing ? editedAt(existing) : 0, gone?.at);
  await putChat({
    id: params.id,
    // keep a user-renamed title; otherwise derive from the first message
    title: existing?.titleCustom ? existing.title : deriveTitle(messages),
    titleCustom: existing?.titleCustom,
    model: params.model,
    vaultLabel: params.vaultLabel,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    messages,
    events: params.events ?? existing?.events ?? [],
    pinned: existing?.pinned,
  });
}

/** Rename a chat (marks the title as user-set so it won't auto-overwrite). */
export async function renameChat(id: string, title: string): Promise<void> {
  const c = await getChat(id);
  if (!c) return;
  const next = title.trim();
  if (!next) return;
  await putChat({ ...c, title: next, titleCustom: true, editedAt: nextEdit(editedAt(c)) });
}

/** Pin / unpin a chat. */
export async function setChatPinned(id: string, pinned: boolean): Promise<void> {
  const c = await getChat(id);
  if (!c) return;
  await putChat({ ...c, pinned, editedAt: nextEdit(editedAt(c)) });
}
