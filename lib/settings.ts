/** Preferences that aren't secret, kept in localStorage. */

import { useSyncExternalStore } from "react";
import type { EngineConfig } from "./engine/protocol";

export interface Settings {
  /** Allow providers that may train on what they receive. Off by default. */
  allowTraining: boolean;
  /** Folders in the vault that are never indexed or read. */
  excluded: string[];
  /** Search by meaning, which sends every note to an embedding provider once. */
  meaning: {
    enabled: boolean;
    model: string;
    /** The vault this was agreed for. Another vault needs its own yes. */
    vaultId: string | null;
  };
}

const KEY = "askvault.settings.v1";
export const DEFAULT_SETTINGS: Settings = {
  allowTraining: false,
  excluded: [],
  meaning: { enabled: false, model: "openai/text-embedding-3-small", vaultId: null },
};

let cached: Settings | null = null;
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  if (cached) return cached;
  if (typeof localStorage === "undefined") return DEFAULT_SETTINGS;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
    cached = {
      allowTraining: saved.allowTraining === true,
      excluded: Array.isArray(saved.excluded) ? saved.excluded : [],
      meaning: { ...DEFAULT_SETTINGS.meaning, ...saved.meaning },
    };
  } catch {
    cached = DEFAULT_SETTINGS;
  }
  return cached;
}

export function saveSettings(patch: Partial<Settings>): Settings {
  cached = { ...getSettings(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(cached));
  listeners.forEach((l) => l());
  return cached;
}

export function subscribeSettings(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribeSettings, getSettings, () => DEFAULT_SETTINGS);
}

/** The yes to sending notes counts only for the vault it was given for. */
export function meaningIsOn(settings: Settings, vaultId: string): boolean {
  return settings.meaning.enabled && settings.meaning.vaultId === vaultId;
}

export function engineConfig(settings: Settings, apiKey: string, vaultId: string): EngineConfig {
  return {
    excluded: settings.excluded,
    embedding: meaningIsOn(settings, vaultId)
      ? { apiKey, model: settings.meaning.model, allowTraining: settings.allowTraining }
      : null,
  };
}

export function resetSettingsForTests() {
  cached = null;
}
