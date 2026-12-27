/** One search over names and titles, shared by the sidebar and the command menu. */

import { useEffect, useState } from "react";
import type { Report } from "@/lib/analysis/types";
import type { StoredChat } from "@/lib/chats";
import type { Engine, NoteMeta, SectionHit } from "@/lib/engine/protocol";

const termsOf = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);
const hasAll = (text: string, terms: string[]) => terms.every((t) => text.includes(t));

/** Notes whose name or folder has every word; names that start with it come first. */
export function findNotes(notes: NoteMeta[], query: string, limit: number): NoteMeta[] {
  const terms = termsOf(query);
  if (!terms.length) return [];
  const ranked: { note: NoteMeta; rank: number }[] = [];
  for (const note of notes) {
    const path = note.path.toLowerCase();
    if (!hasAll(path, terms)) continue;
    const name = path.slice(path.lastIndexOf("/") + 1);
    ranked.push({ note, rank: name.startsWith(terms[0]) ? 0 : hasAll(name, terms) ? 1 : 2 });
  }
  return ranked.sort((a, b) => a.rank - b.rank || a.note.path.length - b.note.path.length).slice(0, limit).map((r) => r.note);
}

export function findChats(chats: StoredChat[], query: string, limit: number): StoredChat[] {
  const terms = termsOf(query);
  if (!terms.length) return [];
  const inTitle = chats.filter((c) => hasAll(c.title.toLowerCase(), terms));
  const inText = chats.filter(
    (c) =>
      !inTitle.includes(c) &&
      hasAll(c.messages.flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : ""))).join(" ").toLowerCase(), terms),
  );
  return [...inTitle, ...inText].slice(0, limit);
}

export function findReports(reports: Report[], query: string, limit: number): Report[] {
  const terms = termsOf(query);
  if (!terms.length) return [];
  return reports.filter((r) => hasAll(`${r.title} ${r.question}`.toLowerCase(), terms)).slice(0, limit);
}

/** Matches inside notes, shortly after typing stops. By keyword only, so nothing leaves the device. */
export function useInNotes(engine: Engine, query: string, limit: number): SectionHit[] {
  const [hits, setHits] = useState<SectionHit[]>([]);
  const q = query.trim();
  useEffect(() => {
    if (q.length < 3) return setHits([]);
    let live = true;
    const timer = setTimeout(
      () => engine.search(q, { limit, mode: "keyword" }).then((h) => live && setHits(h), () => live && setHits([])),
      180,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [engine, q, limit]);
  return hits;
}
