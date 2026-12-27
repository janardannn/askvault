/**
 * Everything secret lives in one blob, encrypted with the user's passphrase.
 * The passphrase itself is never stored, so changing a secret asks for it again.
 */

import { decryptSecret, encryptSecret } from "./crypto";
import { loadKeyBlob, saveKeyBlob } from "./store";

export interface Secrets {
  openrouter: string;
  /** The user's own Turso (libSQL) database. */
  database?: { url: string; token: string };
  /** Random key that encrypts synced data; base64. */
  syncKey?: string;
}

export class WrongPassphrase extends Error {
  constructor() {
    super("That passphrase isn't right.");
    this.name = "WrongPassphrase";
  }
}

/** Earlier versions encrypted the bare OpenRouter key, so accept that too. */
export function parseSecrets(plain: string): Secrets {
  if (plain.startsWith("{")) return JSON.parse(plain) as Secrets;
  return { openrouter: plain };
}

export async function saveSecrets(secrets: Secrets, passphrase: string): Promise<void> {
  saveKeyBlob(await encryptSecret(JSON.stringify(secrets), passphrase));
}

export async function unlockSecrets(passphrase: string): Promise<Secrets> {
  const blob = loadKeyBlob();
  if (!blob) throw new Error("No key is saved in this browser.");
  let plain: string;
  try {
    plain = await decryptSecret(blob, passphrase);
  } catch {
    throw new WrongPassphrase();
  }
  return parseSecrets(plain);
}

/** Checks the passphrase first, so a wrong one leaves everything as it was. */
export async function updateSecrets(
  passphrase: string,
  patch: Partial<Secrets>,
): Promise<Secrets> {
  const next = { ...(await unlockSecrets(passphrase)), ...patch };
  await saveSecrets(next, passphrase);
  return next;
}

export async function changePassphrase(current: string, next: string): Promise<Secrets> {
  const secrets = await unlockSecrets(current);
  await saveSecrets(secrets, next);
  return secrets;
}

export type KeyCheck =
  | { ok: true; summary: string }
  | { ok: false; rejected: boolean; summary: string };

/** Ask OpenRouter about a key. The key goes nowhere else. */
export async function checkKey(apiKey: string): Promise<KeyCheck> {
  try {
    const res = await fetch("https://openrouter.ai/api/v1/key", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (res.status === 401 || res.status === 403)
      return { ok: false, rejected: true, summary: "OpenRouter rejected this key." };
    if (!res.ok)
      return { ok: false, rejected: false, summary: `OpenRouter answered with an error (${res.status}).` };
    const data = (await res.json())?.data ?? {};
    const left = data.limit_remaining;
    return {
      ok: true,
      summary:
        typeof left === "number"
          ? `The key works. $${left.toFixed(2)} left on its limit.`
          : "The key works.",
    };
  } catch {
    return { ok: false, rejected: false, summary: "Couldn't reach OpenRouter to check the key." };
  }
}
