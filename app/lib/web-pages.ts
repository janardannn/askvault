/** The web pages behind an answer, read from its tool calls. */

import { siteOf, webAddress, type WebPage } from "@/lib/web-search";

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface PageFound extends WebPage {
  site: string;
  /** The answer links to it. */
  cited: boolean;
}

/** What one search found. A chat from elsewhere can hold anything, so only real web addresses count. */
export function pagesOf(part: any): Omit<PageFound, "cited">[] {
  if (part?.type !== "tool-search_web" || part.state !== "output-available" || !Array.isArray(part.output?.pages)) return [];
  return part.output.pages.flatMap((p: any) => {
    const url = webAddress(p?.url);
    return url ? [{ url, site: siteOf(url), title: String(p.title || siteOf(url)), text: typeof p.text === "string" ? p.text : "" }] : [];
  });
}

/** Whether `text` has this address in it, and not only as the start of a longer one. */
function linksTo(text: string, url: string): boolean {
  const address = url.replace(/#.*$/, "").replace(/\/$/, "");
  for (let at = text.indexOf(address); at >= 0; at = text.indexOf(address, at + 1))
    if (!/^(?:[\w~%&=+/?(-]|[.,;:!$'*@][\w/])/.test(text.slice(at + address.length).replace(/^\//, ""))) return true;
  return false;
}

/** Every page once, the ones the answer links to first. */
export function webPagesIn(parts: any[]): PageFound[] {
  const found = new Map<string, Omit<PageFound, "cited">>();
  for (const page of parts.flatMap(pagesOf)) if (!found.has(page.url)) found.set(page.url, page);
  if (!found.size) return [];
  const said = parts.map((p) => (p?.type === "text" ? String(p.text) : "")).join("\n");
  return [...found.values()].map((p) => ({ ...p, cited: linksTo(said, p.url) })).sort((a, b) => Number(b.cited) - Number(a.cited));
}
