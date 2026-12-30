/** The person's settings, saved in their database. */

import { formatOf } from "./attach/format";
import type { AnswerFormat } from "./attach/types";
import type { Mode } from "./use-actions";
import { AUTO_FREE } from "./catalog";
import { deskIfOpen } from "./desk";
import { asChoice, type EffortChoice } from "./effort";
import type { EngineConfig } from "./engine/protocol";
import { byField, stored, useStored } from "./use-stored";
import { isLeftOut } from "./vault-browser";

/** A yes to letting a model read notes. */
export interface Agreement {
  enabled: boolean;
  model: string;
  /** The vault this was agreed for. Another vault needs its own yes. */
  vaultId: string | null;
  /** OpenRouter's names for the companies this was agreed for. No other may receive anything. */
  providers: string[];
  /** The person has read that the entries of a memory are sent as well. */
  memory?: true;
}

/** What a chat may use, for people who want to steer cost and depth. */
export const CHAT_CHOICES = {
  /** How long a provider is asked to hold what a chat has sent, so that it costs less the next time. */
  reuse: ["off", "short", "long"],
  /** How many times the model may be asked for one answer. Each time it can look things up. */
  steps: [8, 16, 32],
  /** How many sections a search returns, unless the model asks for another number. */
  matches: [4, 8, 16],
  /** How many times one answer may search the web, when that is on. Each search costs extra. */
  searches: [5, 10, 20],
  /** The most tokens of a chat that are sent at once. 0 is as many as the model can hold. */
  space: [16_000, 64_000, 0],
  /** The most tokens in one step of an answer, thinking included. 0 is as many as the model can write. */
  length: [4_000, 16_000, 0],
} as const;

export type ChatOptions = { [K in keyof typeof CHAT_CHOICES]: (typeof CHAT_CHOICES)[K][number] };
export type Reuse = ChatOptions["reuse"];

export interface Settings {
  /** Allow providers that may train on what they receive. Off by default. */
  allowTraining: boolean;
  /** Folders that are never indexed or read, by vault id. Read it with `excludedIn`. */
  excluded: Record<string, string[]>;
  /** Folders a vault leaves out only because another one does, by vault id, until the person has read about it. */
  carriedOver: Record<string, string[]>;
  /** What a vault has already followed another one in, as "other vault's id/folder", by vault id. Taking it back then lasts. */
  followed: Record<string, string[]>;
  /** The folder whose notes are prompts, by vault id. */
  promptFolder: Record<string, string>;
  /** Search by meaning, which sends every note to an embedding provider once. */
  meaning: Agreement;
  /** A second model that puts the best matches first, which sends it parts of notes with every search the assistant makes. */
  rerank: Agreement;
  chat: ChatOptions;
  /** How long models think in chats that have no choice of their own. */
  effort: EffortChoice;
  /** What a new chat starts with, besides the model, the effort and the memory. */
  starts: {
    /** The assistant may search the web. */
    web: boolean;
    mode: Mode;
    /** For every question that has no other one. Without it, the model chooses. */
    format?: AnswerFormat;
  };
  /** Whether chats say what things cost. Settings always does, since that is where money is agreed to. */
  prices: boolean;
  /** What the assistant may do by itself in a chat. */
  helps: {
    /** Suggest reading every relevant note. */
    suggest: boolean;
    /** Ask back when a question is unclear. */
    askBack: boolean;
    /** Have a small model name the chat. */
    name: boolean;
  };
  memory: {
    /** What fits a question goes along with it. */
    use: boolean;
    /** Learn from chats. */
    learn: boolean;
    /** When that was last switched on. What was said before stays unread. */
    since: number;
    /** The model that learns. Without one, askvault chooses a small one. */
    model?: string;
    /** False keeps it from learning from the notes that were opened for an answer. */
    notes?: false;
  };
  /** Vaults whose notes are also saved in the database, locked with the passphrase, by id. */
  copies: string[];
  /** The page for setting up was finished, so it doesn't come again. */
  ready: boolean;
  /** Chats from before were locked with the passphrase, and the person hasn't read about it yet. */
  lockedNews: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  allowTraining: false,
  excluded: {},
  carriedOver: {},
  followed: {},
  promptFolder: {},
  meaning: { enabled: false, model: "openai/text-embedding-3-small", vaultId: null, providers: [] },
  rerank: { enabled: false, model: "mongodb/rerank-3-lite", vaultId: null, providers: [] },
  chat: { reuse: "short", steps: 16, matches: 8, searches: 5, space: 0, length: 0 },
  effort: "usual",
  starts: { web: false, mode: "ask" },
  prices: true,
  helps: { suggest: true, askBack: true, name: true },
  memory: { use: true, learn: true, since: 0 },
  copies: [],
  ready: false,
  lockedNews: false,
};

/** Holds the one list that all vaults used to share. It counts for each vault until that one has its own. */
const EVERY_VAULT = "*";

const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((x) => typeof x === "string") : []);
const textsById = (lists: object | null | undefined) => Object.fromEntries(Object.entries(lists ?? {}).map(([id, list]) => [id, texts(list)]));
const textById = (saved: unknown) =>
  Object.fromEntries(Object.entries(saved && typeof saved === "object" ? saved : {}).filter(([, text]) => typeof text === "string" && text)) as Record<string, string>;

const agreement = (usual: Agreement, saved: Partial<Agreement> | undefined): Agreement => ({ ...usual, ...saved, providers: texts(saved?.providers) });

const chatOptions = (saved: Partial<Record<string, unknown>> | null | undefined) =>
  Object.fromEntries(
    Object.entries(CHAT_CHOICES).map(([key, choices]) => [
      key,
      (choices as readonly unknown[]).includes(saved?.[key]) ? saved![key] : DEFAULT_SETTINGS.chat[key as keyof ChatOptions],
    ]),
  ) as ChatOptions;

function parse(saved: unknown): Settings {
  const { allowTraining, excluded, carriedOver, followed, promptFolder, meaning, rerank, chat, effort, starts, prices, helps, memory, copies, ready, lockedNews } = (saved ?? {}) as Partial<Settings>;
  return {
    allowTraining: allowTraining === true,
    excluded: textsById(Array.isArray(excluded) ? { [EVERY_VAULT]: excluded } : excluded),
    carriedOver: textsById(carriedOver),
    followed: textsById(followed),
    promptFolder: textById(promptFolder),
    meaning: agreement(DEFAULT_SETTINGS.meaning, meaning),
    rerank: agreement(DEFAULT_SETTINGS.rerank, rerank),
    chat: chatOptions(chat),
    effort: asChoice(effort) ?? DEFAULT_SETTINGS.effort,
    starts: { web: starts?.web === true, mode: starts?.mode === "thorough" ? "thorough" : "ask", ...(formatOf(starts?.format) && { format: starts!.format }) },
    prices: prices !== false,
    helps: { suggest: helps?.suggest !== false, askBack: helps?.askBack !== false, name: helps?.name !== false },
    memory: { use: memory?.use !== false, learn: memory?.learn !== false, since: typeof memory?.since === "number" ? memory.since : 0, ...(typeof memory?.model === "string" && memory.model && { model: memory.model }), ...(memory?.notes === false && { notes: false }) },
    copies: texts(copies),
    ready: ready === true,
    lockedNews: lockedNews === true,
  };
}

/** Stands for lists that weren't loaded. It looks empty, so `excludedIn` and `excludedAnywhere` refuse to read it. */
const NOT_LOADED: Settings["excluded"] = Object.freeze({});

const settings = stored<Settings>("settings", parse, {
  empty: { ...parse(null), excluded: NOT_LOADED },
  // each yes was given for one model and its companies, so parts of two would make one that nobody gave
  merge: byField({ join: ["excluded", "carriedOver", "followed"], whole: ["meaning", "rerank"] }),
});

export const getSettings = settings.get;
export const useSettings = () => useStored(settings);
/** Whether chats say what things cost. */
export const usePrices = () => useSettings().prices;

/** Pass a function when the change builds on what is saved, which another tab may just have changed. */
export function saveSettings(change: Partial<Settings> | ((now: Settings) => Partial<Settings>)): void {
  const now = getSettings();
  settings.set({ ...now, ...(typeof change === "function" ? change(now) : change) });
}

/** Learning from chats starts anew each time it is switched on. */
export function learnFromChats(on: boolean): void {
  const since = Date.now();
  saveSettings(({ memory }) => ({ memory: { ...memory, learn: on, ...(on && !memory.learn && { since }) } }));
}

/** Null has askvault choose. */
export function learnWith(model: string | null): void {
  saveSettings(({ memory: { model: _, ...memory } }) => ({ memory: { ...memory, ...(model && { model }) } }));
}

/** Whether it also learns from the notes that are opened for an answer. */
export function learnFromOpened(on: boolean): void {
  saveSettings(({ memory: { notes: _, ...memory } }) => ({ memory: { ...memory, ...(!on && { notes: false }) } }));
}

export const startWith = (change: Partial<Settings["starts"]>): void => saveSettings(({ starts }) => ({ starts: { ...starts, ...change } }));

const PATIENCE = 2_000;
let heard: { from: unknown; at: number } = { from: null, at: 0 };

/**
 * Takes in what was changed on other devices, for right before something is
 * sent: a folder can have been left out there just now. It never takes long.
 * Without an answer nothing can be sent either, since all of that goes through
 * the same server. For many requests one after the other, `maxAge` says how old
 * an answer may be to count.
 */
export async function catchUp(maxAge = 0): Promise<void> {
  const desk = deskIfOpen();
  if (maxAge && desk && desk === heard.from && Date.now() - heard.at < maxAge) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((done) => (timer = setTimeout(done, PATIENCE)));
  await Promise.race([desk?.refresh().then(() => (heard = { from: desk, at: Date.now() })).catch(() => {}), late]);
  clearTimeout(timer);
}

const NONE: string[] = [];

/** Not knowing which folders are left out must never look like leaving nothing out. */
function known({ excluded }: Settings): Settings["excluded"] {
  if (excluded === NOT_LOADED) throw new Error("Your settings aren't loaded, so askvault doesn't know which folders to leave out.");
  return excluded;
}

/** Throws when the settings aren't loaded. */
export function excludedIn(settings: Settings, vaultId: string): string[] {
  const excluded = known(settings);
  return excluded[vaultId] ?? excluded[EVERY_VAULT] ?? NONE;
}

/** For notes that may come from any vault: too many folders is safe, too few isn't. Throws when the settings aren't loaded. */
export const excludedAnywhere = (settings: Settings): string[] => [...new Set(Object.values(known(settings)).flat())];

/** The person's own choice of folders for a vault. */
export function leaveOut(vaultId: string, folders: string[]): void {
  saveSettings((now) => {
    const before = excludedIn(now, vaultId);
    const news = new Set(folders.filter((f) => !before.includes(f)).map((f) => `${vaultId}/${f}`));
    // a new choice counts again in vaults that had followed an earlier one and taken it back
    const followed = Object.fromEntries(Object.entries(now.followed).map(([id, list]) => [id, list.filter((x) => !news.has(x))]));
    return { excluded: { ...now.excluded, [vaultId]: folders }, followed };
  });
}

export const hasFollowed = ({ followed }: Settings, vaultId: string, from: string, folder: string) =>
  !!followed[vaultId]?.includes(`${from}/${folder}`);

/** Leaves out what other vaults leave out, and has the person told about it. */
export function followOthers(vaultId: string, others: { from: string; folder: string }[]): void {
  if (!others.length) return;
  saveSettings((now) => {
    const own = excludedIn(now, vaultId);
    const added: string[] = [];
    for (const { folder } of others) if (!isLeftOut(folder, [...own, ...added])) added.push(folder);
    const followed = { ...now.followed, [vaultId]: [...(now.followed[vaultId] ?? []), ...others.map((o) => `${o.from}/${o.folder}`)] };
    if (!added.length) return { followed };
    return {
      followed,
      excluded: { ...now.excluded, [vaultId]: [...own, ...added] },
      carriedOver: { ...now.carriedOver, [vaultId]: [...new Set([...(now.carriedOver[vaultId] ?? []), ...added])] },
    };
  });
}

export const promptFolderIn = ({ promptFolder }: Settings, vaultId: string): string | null => promptFolder[vaultId] ?? null;

/** Null stops taking prompts from the vault. */
export function choosePromptFolder(vaultId: string, folder: string | null): void {
  saveSettings(({ promptFolder }) => {
    const { [vaultId]: _, ...others } = promptFolder;
    return { promptFolder: folder ? { ...others, [vaultId]: folder } : others };
  });
}

/** The yes to sending notes counts only for the vault and the companies it was given for. */
const counts = (yes: Agreement, vaultId: string) => yes.enabled && yes.vaultId === vaultId && yes.providers.length > 0;

export const meaningIsOn = ({ meaning }: Settings, vaultId: string): boolean => counts(meaning, vaultId);
/** For the memory as well, which the yes has to have spoken of. */
export const memoryMeaningIsOn = (settings: Settings, vaultId: string): boolean => meaningIsOn(settings, vaultId) && !!settings.meaning.memory;
export const rerankIsOn = ({ rerank }: Settings, vaultId: string): boolean => counts(rerank, vaultId);

export function engineConfig(settings: Settings, vaultId: string): EngineConfig {
  const { meaning, rerank, allowTraining } = settings;
  const agreed = ({ model, providers }: Agreement) => ({ model, providers, allowTraining });
  return {
    excluded: excludedIn(settings, vaultId),
    embedding: meaningIsOn(settings, vaultId) ? agreed(meaning) : null,
    ...(rerankIsOn(settings, vaultId) && { rerank: agreed(rerank) }),
  };
}

const declined = stored<string[]>("meaning-offer", texts, { merge: (_, mine, theirs) => [...new Set([...theirs, ...mine])] });

/** Whether the offer to search this vault by meaning was put away, and how to do that. */
export function useMeaningOffer(vaultId: string): [isPutAway: boolean, putAway: () => void] {
  return [useStored(declined).includes(vaultId), () => declined.set([...declined.get(), vaultId])];
}

// ---- the model ----------------------------------------------------------------

export const DEFAULT_MODEL = AUTO_FREE;

/** The model for all chats that have none of their own. */
const model = stored<string>("model", (saved) => (typeof saved === "string" && saved ? saved : DEFAULT_MODEL));

export const loadModel = model.get;
export const saveModel = model.set;
export const useModel = () => useStored(model);
