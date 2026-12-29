/** Questions to start from, made from what is really in the vault. */

import type { IconName } from "@/app/components/ui/Icon";
import type { Facets, Filters, NoteMeta } from "@/lib/engine/protocol";
import { fileName, plural } from "./format";

export interface Starter {
  text: string;
  from: string; // why this one is offered
  icon: IconName;
  filters?: Filters;
}

const topFolders = (f: Facets) =>
  f.folders.filter((x) => !x.path.includes("/")).sort((a, b) => b.notes - a.notes);

export function askStarters(facets: Facets, recent: NoteMeta[]): Starter[] {
  const [first, second] = topFolders(facets);
  const [tag, otherTag] = facets.tags;
  const [latest, earlier] = recent;
  const out: (Starter | false | undefined)[] = [
    latest && { text: `What is ${fileName(latest.path)} about, and what does it link to?`, from: "Your latest note", icon: "note" },
    first && { text: `What is still open or undecided in ${first.path}?`, from: `${first.path}, ${plural(first.notes, "note")}`, icon: "folder" },
    tag && { text: `What have I written about #${tag.tag}?`, from: `#${tag.tag}, ${plural(tag.notes, "note")}`, icon: "tag" },
    recent.length > 2 && { text: "What have I been working on this week?", from: "Your recent notes", icon: "calendar" },
    second && { text: `Give me a short overview of ${second.path}`, from: `${second.path}, ${plural(second.notes, "note")}`, icon: "folder" },
    otherTag && tag
      ? { text: `How do #${tag.tag} and #${otherTag.tag} connect in my notes?`, from: "Your top two tags", icon: "link" }
      : earlier && { text: `Which notes are similar to ${fileName(earlier.path)}?`, from: "A recent note", icon: "meaning" },
  ];
  return out.filter((s): s is Starter => !!s);
}

export function thoroughStarters(facets: Facets): Starter[] {
  const [first, second] = topFolders(facets);
  const [tag] = facets.tags;
  const out: (Starter | false | undefined)[] = [
    tag && { text: `How has my thinking on ${tag.tag} changed over time?`, from: `#${tag.tag}, ${plural(tag.notes, "note")}`, icon: "tag", filters: { tags: [tag.tag] } },
    first && { text: `List every decision in ${first.path}, with its date and reason`, from: `${first.path}, ${plural(first.notes, "note")}`, icon: "folder", filters: { folder: first.path } },
    second && { text: `Where do my notes in ${second.path} contradict each other?`, from: `${second.path}, ${plural(second.notes, "note")}`, icon: "folder", filters: { folder: second.path } },
  ];
  return out.filter((s): s is Starter => !!s);
}
