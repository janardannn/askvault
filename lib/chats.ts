/** Saved conversations. They are held in memory, and saved in the person's database behind that. */

import type { UIMessage } from "ai";
import { PICTURE_URL } from "./attach/schema";
import { attachedIn } from "./attach/send";
import { Damaged, desk, type Next } from "./desk";
import type { EffortChoice } from "./effort";
import type { Filters } from "./engine/protocol";
import { withoutNotes } from "./keep";
import { isInVault } from "./keep-shapes";
import { checkChat, editedAt, nextEdit } from "./records";
import { keepReports, reportsIn, thoroughIn, withThorough, type Thorough } from "./thorough";

export interface MetaEvt {
  id: string;
  kind: "model" | "compact" | "error";
  label?: string;
  reason?: string; // for error events — clean human message
  detail?: string; // for error events — raw error (shown on "show details")
  model?: string; // for error events
  settings?: "key" | "models"; // for error events — where it can be fixed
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
  named?: true; // a small model named it, which counts until the user does
  /** The model choice of this chat alone. Missing means it follows the one for all chats. */
  pref?: string;
  /** The same for how long the model thinks. */
  effort?: string;
  /** When one of the two was last chosen. */
  choseAt?: number;
  /** False keeps the memory out of this chat: nothing goes in, and nothing is learned from it. */
  memory?: false;
  /** When it was let in again. What was said before stays unread. */
  learnFrom?: number;
  /** Kept out of sight, see lib/hidden.ts. Nothing is learned from it either. */
  hidden?: true;
  /** The reports that were ever in it while it was hidden, also those that were edited out since. */
  hides?: string[];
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

export const lastQuestion = (messages: UIMessage[]) => messages.filter((m) => m.role === "user").at(-1);

/** What the notes were limited to when this question was sent. Kept with the question. */
export function filtersOf(question: UIMessage | undefined): Filters {
  return (question?.metadata as { filters?: Filters } | undefined)?.filters ?? {};
}

/** The same for a thorough question, whose filter can be changed in the list of notes until the reading starts. */
export function limitsOf(question: UIMessage | undefined, answer: UIMessage | undefined): Filters {
  const scope = thoroughIn(answer)?.scope;
  return (scope && scope.kind !== "notes" && scope.filters) || thoroughIn(answer)?.limits || filtersOf(question);
}

/** Newest first. Waits until all of them are here, and rejects when they can't be loaded. */
export async function listChats(): Promise<StoredChat[]> {
  const all = await desk().list<StoredChat>("chat");
  return all.map(listable).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Imports weren't always checked, and one chat without a proper title must not break the whole list. */
function listable(chat: StoredChat): StoredChat {
  const sound = (m: UIMessage | null) => Array.isArray(m?.parts) && m.parts.every((p) => typeof p?.type === "string");
  const messages = Array.isArray(chat.messages) ? chat.messages : [];
  if (typeof chat.title === "string" && messages === chat.messages && messages.every(sound)) return chat;
  return { ...chat, title: typeof chat.title === "string" ? chat.title : "Untitled chat", messages: messages.filter(sound) };
}

/** Null when there is none. Rejects when it can't be loaded. */
export async function getChat(id: string): Promise<StoredChat | null> {
  const chat = await desk().get<StoredChat>("chat", id);
  return chat && listable(chat);
}

export async function putChat(chat: StoredChat): Promise<void> {
  putPictures(chat.id, chat.messages);
  await change(chat.id, () => chat);
}

export async function deleteChat(id: string): Promise<void> {
  const before = desk().peek<StoredChat>("chat", id)?.value?.messages;
  await desk().remove("chat", id);
  dropPictures(id, before, []);
}

/**
 * Changes a chat in one step, so a deletion or an edit that happens meanwhile
 * is never undone. `next` may return null to leave everything as it is. It can
 * run more than once, so it does nothing else. This is the only way into the
 * database for a chat, and the text of notes stays outside.
 */
const change = (id: string, next: Next<StoredChat>): Promise<boolean> =>
  desk().change<StoredChat>("chat", id, (now, gone) => {
    const made = next(now, gone);
    return made && mayBeSaved(made);
  });

const EVENT = { id: true, kind: true, label: true, reason: true, detail: false, model: true, settings: true, afterId: true } satisfies Record<keyof MetaEvt, boolean>;
const CHAT = {
  id: true, title: true, model: true, vaultLabel: true, createdAt: true, updatedAt: true, editedAt: true, messages: true, events: true,
  pinned: true, titleCustom: true, named: true, pref: true, effort: true, choseAt: true, memory: true, learnFrom: true, hidden: true, hides: true,
} satisfies Record<keyof StoredChat, boolean>;
const only = <T extends object>(value: T, fields: Record<string, boolean>) => Object.fromEntries(Object.entries(value).filter(([key]) => fields[key])) as T;

/** An error is saved without its details, since those can repeat what was sent. */
const mayBeSaved = (chat: StoredChat): StoredChat => ({
  ...only(chat, CHAT),
  messages: withoutNotes(chat.messages).messages,
  ...(Array.isArray(chat.events) && { events: chat.events.map((e) => only(e, EVENT)) }),
});

// ---- pictures from outside the vault ------------------------------------------

/** Every chat has its own, so they go when it goes. */
export const pictureId = (chat: string, id: string) => `${chat.slice(0, 8)}-${id}`;

/** Null when it is gone or damaged. Rejects when it can't be loaded. */
export async function getPicture(chat: string, id: string): Promise<string | null> {
  const found = await desk()
    .get<{ url: string }>("picture", pictureId(chat, id))
    .catch((err) => {
      if (err instanceof Damaged) return null;
      throw err;
    });
  return typeof found?.url === "string" && PICTURE_URL.test(found.url) ? found.url : null;
}

/** They are in memory at once, and saved behind that. Should that fail, the desk says so and tries again. */
function putPictures(chat: string, messages: UIMessage[]): void {
  for (const { id, url } of withoutNotes(messages).pictures) void desk().change<{ url: string }>("picture", pictureId(chat, id), (now) => (now ? null : { url })).catch(() => {});
}

const picturesIn = (messages: UIMessage[] = []): string[] =>
  withoutNotes(messages).messages.flatMap((m) => attachedIn(m).flatMap((p) => (p.kind === "picture" && !isInVault(p) && p.was ? [p.was] : [])));

/** Deletes the pictures that were in this chat `before`, and in no chat any more. */
function dropPictures(chat: string, before: UIMessage[] | undefined, now: UIMessage[]): void {
  const still = new Set(picturesIn(now));
  const gone = new Set(picturesIn(before).filter((id) => !still.has(id)).map((id) => pictureId(chat, id)));
  if (!gone.size) return;
  void listChats()
    .then((chats) => {
      // the start of an id that came with an import needn't be the only one like it
      for (const c of chats) for (const id of picturesIn(c.messages)) gone.delete(pictureId(c.id, id));
      return Promise.all([...gone].map((id) => desk().remove("picture", id)));
    })
    .catch(() => {}); // then they stay, and nobody sees them
}

const time = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

/** An exported chat as it would be stored, or null when it is damaged. Early exports left some fields out. */
function fromFile(value: unknown): StoredChat | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<StoredChat>;
  const updatedAt = time(raw.updatedAt, Date.now());
  const { editedAt: edited, ...rest } = raw;
  const chat = checkChat({
    ...rest,
    title: raw.title ?? "",
    model: raw.model ?? "",
    vaultLabel: raw.vaultLabel ?? "imported",
    createdAt: time(raw.createdAt, updatedAt),
    updatedAt,
    ...(time(edited, 0) ? { editedAt: edited } : {}),
    events: Array.isArray(raw.events) ? raw.events : [],
    pinned: !!raw.pinned,
    titleCustom: !!raw.titleCustom,
  });
  return chat && { ...chat, title: chat.title || deriveTitle(chat.messages) };
}

/** Import chats from an export file, merging by id. The newer of two versions stays. */
export async function importChats(raw: unknown): Promise<{ added: number; damaged: number }> {
  await desk().loaded("chat"); // or what is saved already could be taken for new
  const list = Array.isArray(raw) ? raw : (raw as { chats?: unknown } | null)?.chats;
  if (!Array.isArray(list)) throw new Error("There are no chats in this file.");
  let added = 0;
  let damaged = 0;
  for (const value of list) {
    const chat = fromFile(value);
    if (!chat) {
      damaged++;
      continue;
    }
    const saved = await change(chat.id, (now, gone) => {
      const [newer, older] = now && editedAt(now) >= editedAt(chat) ? [now, chat] : [chat, now];
      const messages = keepReports(newer.messages, older?.messages);
      if (messages !== newer.messages) return { ...newer, messages, editedAt: nextEdit(editedAt(newer), older && editedAt(older)) };
      if (newer === now) return null;
      // importing a chat that was deleted since is a request to have it back
      return gone && gone.at >= editedAt(chat) ? { ...chat, editedAt: nextEdit(gone.at) } : chat;
    });
    if (!saved) continue;
    putPictures(chat.id, chat.messages);
    added++;
  }
  return { added, damaged };
}

/**
 * Adds what another browser said in this chat to the messages here. `held` are
 * the ids that were ever shown here, so what is missing now was taken out on
 * purpose. A question and its answer stay together.
 */
function withUnseen(messages: UIMessage[], stored: UIMessage[] | undefined, held: ReadonlySet<string> | undefined): UIMessage[] {
  const isNew = (m: UIMessage) => !!held && !held.has(m.id) && !messages.some((x) => x.id === m.id);
  if (!stored?.some(isNew)) return messages;
  const turns = (all: UIMessage[]) => all.reduce<UIMessage[][]>((sum, m) => (m.role === "user" || !sum.length ? [...sum, [m]] : [...sum.slice(0, -1), [...sum.at(-1)!, m]]), []);
  const result = turns(messages);
  let at = -1; // the turn the one before belongs to
  for (const turn of turns(stored)) {
    const same = result.findIndex(([first]) => first.id === turn[0].id);
    const unseen = turn.filter(isNew);
    if (same >= 0) result[(at = same)].push(...unseen);
    else if (unseen.length) result.splice(++at, 0, unseen);
  }
  return result.flat();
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
  /** The chat's own model choice, or null for none. Missing leaves it as it is. */
  pref?: string | null;
  /** The same for how long the model thinks. */
  effort?: EffortChoice | null;
  /** Whether the memory is used in it. Missing leaves it as it is. */
  memory?: boolean;
  /** Whether a new chat starts out hidden. One that is saved already stays as it is. */
  hidden?: boolean;
  /** The ids of all messages that were ever shown here. What is saved besides them was said in another browser, and stays. */
  held?: ReadonlySet<string>;
  /** For an answer, which can end after its chat was deleted. Only a new question brings a chat back. */
  late?: boolean;
}): Promise<UIMessage[]> {
  // never persist empty-parts stubs — they fail validateUIMessages on reload
  const messages = params.messages.filter(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (m: any) => Array.isArray(m?.parts) && m.parts.length > 0,
  );
  if (messages.length === 0) return [];
  const before = desk().peek<StoredChat>("chat", params.id)?.value?.messages;
  const isNew = (choice: string | null | undefined, before: string | undefined) => choice !== undefined && choice !== (before ?? null);
  const isKept = await change(params.id, (existing, gone) => {
    if (params.late && gone) return null;
    const now = nextEdit(existing ? editedAt(existing) : 0, gone?.at);
    return {
      id: params.id,
      // keep a user-renamed title; otherwise derive from the first message
      title: existing?.titleCustom || existing?.named ? existing.title : deriveTitle(messages),
      titleCustom: existing?.titleCustom,
      ...(existing?.named && { named: true as const }),
      model: params.model,
      vaultLabel: params.vaultLabel,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      messages: withUnseen(keepReports(messages, existing?.messages), existing?.messages, params.held), // a reading can have been started in another tab
      events: params.events ?? existing?.events ?? [],
      pinned: existing?.pinned,
      pref: params.pref === undefined ? existing?.pref : (params.pref ?? undefined),
      effort: params.effort === undefined ? existing?.effort : (params.effort ?? undefined),
      ...((params.memory ?? existing?.memory) === false && { memory: false as const }),
      ...(existing?.learnFrom && { learnFrom: existing.learnFrom }),
      ...((existing ? existing.hidden : params.hidden) && { hidden: true as const, hides: hidesOf(existing) }),
      choseAt: isNew(params.pref, existing?.pref) || isNew(params.effort, existing?.effort) ? now : existing?.choseAt,
    };
  });
  if (isKept) putPictures(params.id, messages); // not for a chat that was deleted while its answer was written
  const saved = (await getChat(params.id))?.messages;
  if (saved) dropPictures(params.id, before, saved);
  return keepReports(messages, saved);
}

/**
 * Saves what was chosen for a thorough answer, or its report, and leaves the rest of the chat as it is.
 * A report that is there already stays. Resolves with what the answer holds now, or null when it is gone.
 */
export async function setThorough(id: string, messageId: string, data: Thorough, vaultId?: string): Promise<Thorough | null> {
  const answerIn = (c: StoredChat | null | undefined) => c?.messages?.find((m) => m?.id === messageId);
  await change(id, (c) => {
    const answer = answerIn(c);
    const holds = thoroughIn(answer);
    if (!c || !holds || (holds.report && holds.report !== data.report)) return null;
    return { ...c, messages: c.messages.map((m) => (m === answer ? withThorough(m, data, vaultId) : m)), editedAt: nextEdit(editedAt(c)) };
  });
  return thoroughIn(answerIn(await getChat(id)));
}

/** Rename a chat (marks the title as user-set so it won't auto-overwrite). */
export async function renameChat(id: string, title: string): Promise<void> {
  const next = title.trim();
  if (!next) return;
  await change(id, (c) => (c ? { ...c, title: next, titleCustom: true, editedAt: nextEdit(editedAt(c)) } : null));
}

/** The name a small model found. Never over one that the person typed. */
export async function setChatName(id: string, title: string): Promise<void> {
  await change(id, (c) => (c && !c.titleCustom && c.title !== title ? { ...c, title, named: true, editedAt: nextEdit(editedAt(c)) } : null));
}

/** Pin / unpin a chat. */
export async function setChatPinned(id: string, pinned: boolean): Promise<void> {
  await change(id, (c) => (c ? { ...c, pinned, editedAt: nextEdit(editedAt(c)) } : null));
}

/** Gives a chat its own model, or null to have it follow the one for all chats again. */
export async function setChatModel(id: string, pref: string | null): Promise<void> {
  await change(id, (c) => (c && (c.pref ?? null) !== pref ? { ...c, pref: pref ?? undefined, choseAt: Date.now(), editedAt: nextEdit(editedAt(c)) } : null));
}

/** Keeps the memory out of a chat, or lets it in again. */
export async function setChatMemory(id: string, on: boolean): Promise<void> {
  await change(id, (c) => {
    if (!c || (c.memory !== false) === on) return null;
    const { memory: _, ...rest } = c;
    return { ...rest, ...(on ? { learnFrom: Date.now() } : { memory: false as const }), choseAt: Date.now(), editedAt: nextEdit(editedAt(c)) };
  });
}

const hidesOf = (chat: StoredChat | undefined) => [...new Set([...(chat?.hides ?? []), ...reportsIn(chat?.messages ?? [])])];

/** Keeps a chat out of sight, or shows it again. What was said while it was hidden is never learned. */
export async function setChatHidden(id: string, hidden: boolean): Promise<void> {
  await change(id, (c) => {
    if (!c || !!c.hidden === hidden) return null;
    const { hidden: _, hides: __, ...rest } = c;
    return { ...rest, ...(hidden ? { hidden: true as const, hides: hidesOf(c) } : { learnFrom: Date.now() }), editedAt: nextEdit(editedAt(c)) };
  });
}

/** Gives a chat its own thinking effort, or null to have it follow the one for all chats again. */
export async function setChatEffort(id: string, effort: EffortChoice | null): Promise<void> {
  await change(id, (c) => (c && (c.effort ?? null) !== effort ? { ...c, effort: effort ?? undefined, choseAt: Date.now(), editedAt: nextEdit(editedAt(c)) } : null));
}
