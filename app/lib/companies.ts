/** Which companies OpenRouter may pass a model's requests to. Read live, because the list changes. */

import { useEffect, useState } from "react";
import { findModel, labelFor } from "@/lib/catalog";
import { useCatalog } from "@/lib/use-catalog";
import { anyOf } from "./format";

export interface Company {
  slug: string; // OpenRouter's name for it, "deepinfra"
  name: string;
}

export async function fetchCompanies(model: string): Promise<Company[]> {
  const res = await fetch(`https://openrouter.ai/api/v1/models/${model}/endpoints`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const endpoints: { tag?: string; provider_name?: string }[] = (await res.json())?.data?.endpoints ?? [];
  const found = new Map<string, string>();
  for (const { tag, provider_name } of endpoints) {
    const slug = tag?.split("/")[0]; // a company can be listed once per region or size
    if (slug) found.set(slug, provider_name ?? slug);
  }
  if (!found.size) throw new Error("No companies are listed.");
  return [...found].map(([slug, name]) => ({ slug, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/** `companies` is null until the list for this very model has loaded. */
export function useCompanies(model: string): { companies: Company[] | null; failed: boolean; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ model: string; companies: Company[] | null } | null>(null);
  useEffect(() => {
    let live = true;
    setResult(null);
    fetchCompanies(model).then(
      (companies) => live && setResult({ model, companies }),
      () => live && setResult({ model, companies: null }),
    );
    return () => {
      live = false;
    };
  }, [model, attempt]);
  const known = result?.model === model ? result : null;
  return { companies: known?.companies ?? null, failed: known?.companies === null, retry: () => setAttempt((n) => n + 1) };
}

/**
 * "Steady, made by Maker. OpenRouter runs this model at DeepInfra or Parasail right now, ..." Who made
 * a model says nothing about who gets the notes. The companies are named only when they are known, and
 * few, and never as a promise: unlike search by meaning, these requests aren't limited to them.
 */
export function useModelOrigin(id: string): string {
  useCatalog(); // names appear once the list has loaded
  const { companies } = useCompanies(id);
  const maker = findModel(id)?.provider;
  const runner =
    companies && companies.length <= 4
      ? `OpenRouter runs this model at ${anyOf(companies.map((c) => c.name))} right now, and may use another company later.`
      : "OpenRouter picks the company that runs it.";
  return `${labelFor(id)}${maker ? `, made by ${maker}` : ""}. ${runner}`;
}

const NAMES: Record<string, string> = {
  azure: "Azure",
  cohere: "Cohere",
  deepinfra: "DeepInfra",
  "google-ai-studio": "Google AI Studio",
  "google-vertex": "Google",
  openai: "OpenAI",
  parasail: "Parasail",
  voyageai: "VoyageAI by MongoDB",
};
/** For the places that only have the saved names, and shouldn't need a connection. */
export const companyName = (slug: string) => NAMES[slug] ?? slug;
