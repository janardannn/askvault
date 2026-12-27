/** Pure helpers for model ids, prices and logos. The list itself is live: see lib/catalog.ts. */

export type Tier = "free" | "affordable" | "premium";

/** "$0.10 / $0.40" (in/out per 1M tokens) or "free". */
export function fmtCost(inCost: number, outCost: number): string {
  if (inCost === 0 && outCost === 0) return "free";
  const f = (n: number) =>
    n >= 1 && Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
  return `${f(inCost)} / ${f(outCost)}`;
}

/** Affordable means at most $3 in and $5 out per 1M tokens. */
export function tierFor(inCost: number, outCost: number): Tier {
  if (inCost === 0 && outCost === 0) return "free";
  if (inCost <= 3 && outCost <= 5) return "affordable";
  return "premium";
}

// model-id provider prefix → vendored lobehub icon slug (public/model-icons/<slug>.svg)
const PROVIDER_ICON: Record<string, string> = {
  openai: "openai",
  anthropic: "claude",
  google: "gemini",
  "x-ai": "grok",
  deepseek: "deepseek",
  qwen: "qwen",
  moonshotai: "kimi",
  minimax: "minimax",
  mistralai: "mistral",
  "meta-llama": "meta",
  meta: "meta",
  "z-ai": "chatglm",
  stepfun: "stepfun",
  nvidia: "nvidia",
};

/** Path to the provider logo for a model id, or null (→ fall back to a dot). */
export function providerIconSrc(id: string): string | null {
  const slug = PROVIDER_ICON[id.split("/")[0]];
  return slug ? `/model-icons/${slug}.svg` : null;
}

/** "openai/gpt-oss-120b:free" → "gpt-oss-120b" */
export function prettifyId(id: string): string {
  return (id.split("/").pop() ?? id).replace(/:free$/, "");
}
