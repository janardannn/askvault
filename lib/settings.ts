/** Preferences that aren't secret, kept in localStorage. */

import type { EngineConfig } from "./engine/protocol";
import { stored, useStored } from "./use-stored";
import { isLeftOut } from "./vault-browser";

export interface Settings {
  /** Allow providers that may train on what they receive. Off by default. */
  allowTraining: boolean;
  /** Folders that are never indexed or read, by vault id. Read it with `excludedIn`. */
  excluded: Record<string, string[]>;
  /** Folders a vault leaves out only because another one does, by vault id, until the person has read about it. */
  carriedOver: Record<string, string[]>;
  /** What a vault has already followed another one in, as "other vault's id/folder", by vault id. Taking it back then lasts. */
  followed: Record<string, string[]>;
  /** Search by meaning, which sends every note to an embedding provider once. */
  meaning: {
    enabled: boolean;
    model: string;
    /** The vault this was agreed for. Another vault needs its own yes. */
    vaultId: string | null;
    /** OpenRouter's names for the companies this was agreed for. No other may receive anything. */
    providers: string[];
  };
}

export const DEFAULT_SETTINGS: Settings = {
  allowTraining: false,
  excluded: {},
  carriedOver: {},
  followed: {},
  meaning: { enabled: false, model: "openai/text-embedding-3-small", vaultId: null, providers: [] },
};

/** Holds the one list that all vaults used to share. It counts for each vault until that one has its own. */
const EVERY_VAULT = "*";

const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((x) => typeof x === "string") : []);
const textsById = (lists: object | null | undefined) => Object.fromEntries(Object.entries(lists ?? {}).map(([id, list]) => [id, texts(list)]));

const settings = stored<Settings>("askvault.settings.v1", (saved) => {
  const { allowTraining, excluded, carriedOver, followed, meaning } = (saved ?? {}) as Partial<Settings>;
  return {
    allowTraining: allowTraining === true,
    excluded: textsById(Array.isArray(excluded) ? { [EVERY_VAULT]: excluded } : excluded),
    carriedOver: textsById(carriedOver),
    followed: textsById(followed),
    meaning: { ...DEFAULT_SETTINGS.meaning, ...meaning, providers: texts(meaning?.providers) },
  };
});

export const getSettings = settings.get;
export const useSettings = () => useStored(settings);

/** Pass a function when the change builds on what is saved, which another tab may just have changed. */
export function saveSettings(change: Partial<Settings> | ((now: Settings) => Partial<Settings>)): void {
  const now = getSettings();
  settings.set({ ...now, ...(typeof change === "function" ? change(now) : change) });
}

const NONE: string[] = [];

export function excludedIn({ excluded }: Settings, vaultId: string): string[] {
  return excluded[vaultId] ?? excluded[EVERY_VAULT] ?? NONE;
}

/** For notes that may come from any vault: too many folders is safe, too few isn't. */
export const excludedAnywhere = ({ excluded }: Settings): string[] => [...new Set(Object.values(excluded).flat())];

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

/** The yes to sending notes counts only for the vault and the companies it was given for. */
export function meaningIsOn({ meaning }: Settings, vaultId: string): boolean {
  return meaning.enabled && meaning.vaultId === vaultId && meaning.providers.length > 0;
}

export function engineConfig(settings: Settings, apiKey: string, vaultId: string): EngineConfig {
  const { model, providers } = settings.meaning;
  return {
    excluded: excludedIn(settings, vaultId),
    embedding: meaningIsOn(settings, vaultId) ? { apiKey, model, providers, allowTraining: settings.allowTraining } : null,
  };
}
