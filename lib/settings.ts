/** Preferences that aren't secret, kept in localStorage. */

import type { EngineConfig } from "./engine/protocol";
import { stored, useStored } from "./use-stored";

export interface Settings {
  /** Allow providers that may train on what they receive. Off by default. */
  allowTraining: boolean;
  /** Folders that are never indexed or read, by vault id. Read it with `excludedIn`. */
  excluded: Record<string, string[]>;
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
  meaning: { enabled: false, model: "openai/text-embedding-3-small", vaultId: null, providers: [] },
};

/** Holds the one list that all vaults used to share. It counts for each vault until that one has its own. */
const EVERY_VAULT = "*";

const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((x) => typeof x === "string") : []);

const settings = stored<Settings>("askvault.settings.v1", (saved) => {
  const { allowTraining, excluded, meaning } = (saved ?? {}) as Partial<Settings>;
  const lists = Array.isArray(excluded) ? { [EVERY_VAULT]: excluded } : (excluded ?? {});
  return {
    allowTraining: allowTraining === true,
    excluded: Object.fromEntries(Object.entries(lists).map(([vaultId, list]) => [vaultId, texts(list)])),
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
