/** Says what a tool call did, in words. Also covers calls saved by earlier versions. */

import type { IconName } from "@/app/components/ui/Icon";
import { fileName, plural, shortDate } from "./format";

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface ToolText {
  icon: IconName;
  doing: string;
  did: string;
  result?: string;
}

export const isTool = (part: any) => typeof part?.type === "string" && part.type.startsWith("tool-");
export const isRunning = (part: any) => part.state === "input-streaming" || part.state === "input-available";

/** Those that look something up in the index. */
const LOOKS_UP = ["tool-search_notes", "tool-find_exact", "tool-list_notes", "tool-read_note", "tool-related_notes"];
export const isLookingUp = (part: any) => part.state === "input-available" && LOOKS_UP.includes(part.type);

function limits(input: any): string {
  // while an answer streams in, a model can send tags as text
  const tags = [input?.tags].flat().filter(Boolean).map(String);
  const out = [
    input?.folder && `in ${input.folder}`,
    tags.length > 0 && `tagged ${tags.map((t) => `#${t.replace(/^#/, "")}`).join(" ")}`,
    input?.after && `from ${shortDate(input.after)}`,
    input?.before && `up to ${shortDate(input.before)}`,
  ].filter(Boolean);
  return out.length ? ` ${out.join(", ")}` : "";
}

/** Of a web search that wasn't made: how many the answer had made before it. null for any other. Earlier versions called it an error. */
export function searchLimit(part: any): number | null {
  if (part?.type !== "tool-search_web") return null;
  const said = part.state === "output-error" ? /^Only (\d+) web searches fit/.exec(String(part.errorText))?.[1] : part.output?.limit;
  return Number(said) || null;
}

const quoted = (s: unknown) => (s ? ` “${String(s)}”` : "");
const list = (x: any): any[] => (Array.isArray(x) ? x : []);

export function toolText(part: any): ToolText {
  const { input, output } = part;
  const ok = part.state === "output-available";
  switch (part.type) {
    case "tool-search_notes":
    case "tool-search_vault": {
      const hits = list(output);
      const notes = new Set(hits.map((h) => h.path)).size;
      const sections = part.type === "tool-search_notes" && hits.length > notes ? `${plural(hits.length, "section")} in ` : "";
      return {
        icon: "search",
        doing: `Searching for${quoted(input?.query)}${limits(input)}`,
        did: `Searched for${quoted(input?.query)}${limits(input)}`,
        result: ok ? (hits.length ? `${sections}${plural(notes, "note")}` : "nothing found") : undefined,
      };
    }
    case "tool-find_exact":
      return {
        icon: "quote",
        doing: `Looking for the exact text${quoted(input?.text ?? input?.query)}${limits(input)}`,
        did: `Looked for the exact text${quoted(input?.text ?? input?.query)}${limits(input)}`,
        result: ok ? (output?.matches ? `${plural(output.matches, "match", "matches")} in ${plural(output.notes, "note")}` : "nothing found") : undefined,
      };
    case "tool-list_notes":
      return {
        icon: "filter",
        doing: `Listing notes${limits(input)}`,
        did: `Listed notes${limits(input)}`,
        result: ok ? plural(Array.isArray(output) ? output.length : (output?.total ?? 0), "note") : undefined,
      };
    case "tool-read_note": {
      const name = input?.path ? ` ${fileName(input.path)}` : " a note";
      const part_ = input?.heading ? `, “${input.heading}”` : "";
      return {
        icon: "note",
        doing: `Reading${name}${part_}`,
        did: `Read${name}${part_}`,
        result: ok && output?.pages > 1 ? `page ${output.page} of ${output.pages}` : output?.truncated ? "first part only" : undefined,
      };
    }
    case "tool-related_notes":
      return {
        icon: "link",
        doing: `Following links from ${fileName(input?.path ?? "a note")}`,
        did: `Followed links from ${fileName(input?.path ?? "a note")}`,
        result: ok ? plural(list(output).length, "related note") : undefined,
      };
    case "tool-search_web": {
      const words = quoted(output?.searched ?? input?.query);
      const pages = list(output?.pages).length;
      if (searchLimit(part)) return { icon: "globe", doing: `Searching the web for${words}`, did: `Didn’t search the web for${words}` };
      return { icon: "globe", doing: `Searching the web for${words}`, did: `Searched the web for${words}`, result: ok ? (pages ? plural(pages, "page") : "nothing found") : undefined };
    }
    case "tool-about_askvault":
      return { icon: "info", doing: "Looking up how askvault is set up", did: "Looked up how askvault is set up" };
    case "tool-look_in_memory": {
      const found = list(output?.entries).length;
      const about = quoted(input?.query);
      return {
        icon: "memory",
        doing: `Looking in the memory${about && ` for${about}`}`,
        did: `Looked in the memory${about && ` for${about}`}`,
        result: ok && output?.entries ? (found ? plural(found, "entry", "entries") : "nothing found") : undefined,
      };
    }
    case "tool-remember": {
      const changed = list(output?.changed).length;
      return { icon: "memory", doing: "Changing the memory", did: changed ? "Changed the memory" : ok ? "Left the memory as it was" : "Couldn’t change the memory", result: changed ? plural(changed, "change") : undefined };
    }
    default: {
      const name = part.type.replace(/^tool-/, "").replace(/_/g, " ");
      return { icon: "sliders", doing: `Using ${name}`, did: `Used ${name}` };
    }
  }
}

/** While a group of steps is still going on. */
export function headline(last: any): string {
  if (last?.type === "tool-search_web") return "Searching the web";
  if (last?.type === "tool-look_in_memory") return "Looking in the memory";
  if (last?.type === "tool-remember") return "Changing the memory";
  return "Looking through your notes";
}

/** "Searched twice, read 3 notes", for a finished group of steps. */
export function summarize(parts: any[]): string {
  const n = (...types: string[]) => parts.filter((p) => types.includes(p.type.slice(5))).length;
  const times = (k: number) => (k === 1 ? "once" : k === 2 ? "twice" : `${k} times`);
  const searches = n("search_notes", "search_vault", "find_exact");
  const reads = n("read_note");
  const lists = n("list_notes");
  const links = n("related_notes");
  const over = parts.filter(searchLimit).length;
  const web = n("search_web") - over;
  const out = [
    searches && `searched ${times(searches)}`,
    lists && (lists === 1 ? "listed notes" : `listed notes ${times(lists)}`),
    reads && `read ${plural(reads, "note")}`,
    links && "followed links",
    web > 0 && `searched the web ${times(web)}`,
    over > 0 && "reached the web search limit",
    n("look_in_memory") && "looked in the memory",
    n("remember") && "changed the memory",
    n("about_askvault") && "looked up how askvault is set up",
  ].filter(Boolean) as string[];
  const text = out.join(", ") || plural(parts.length, "step");
  return text[0].toUpperCase() + text.slice(1);
}
