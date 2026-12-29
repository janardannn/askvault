/**
 * A stand-in until the screens are built anew. The OpenRouter key belongs on the
 * askvault server. Until those screens are there it is typed in after each load,
 * and held in memory only.
 */

export interface Secrets {
  openrouter: string;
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
