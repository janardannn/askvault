/** How askvault searched before the index existed, kept only to compare against. */

const MAX_SEARCH_RESULTS = 25;

/** Notes containing the text exactly as typed, in alphabetical order. */
export function oldSearch(vault: Record<string, string>, query: string): string[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const hits: string[] = [];
  for (const path of Object.keys(vault).sort()) {
    if (hits.length >= MAX_SEARCH_RESULTS) break;
    if (path.toLowerCase().includes(needle) || vault[path].toLowerCase().includes(needle)) hits.push(path);
  }
  return hits;
}

/** The kindest reading: a model that retries one word at a time, longest first, until something turns up. */
export function oldSearchWithRetries(vault: Record<string, string>, query: string): string[] {
  const words = (query.match(/[\p{L}\p{N}]{4,}/gu) ?? []).sort((a, b) => b.length - a.length);
  for (const attempt of [query, ...words]) {
    const hits = oldSearch(vault, attempt);
    if (hits.length) return hits;
  }
  return [];
}
