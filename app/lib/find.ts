/** One search over names and titles, shared by the sidebar and the command menu. */

import { useEffect, useState } from "react";
import type { Report } from "@/lib/analysis/types";
import type { StoredChat } from "@/lib/chats";
import { fold } from "@/lib/engine/filters";
import type { Engine, NoteMeta, SectionHit } from "@/lib/engine/protocol";
import { reportsIn } from "@/lib/thorough";

const termsOf = (q: string) => fold(q).split(/\s+/).filter(Boolean);
const hasAll = (text: string, terms: string[]) => terms.every((t) => text.includes(t));

/** Notes whose name or folder has every word; names that start with it come first. */
export function findNotes(notes: NoteMeta[], query: string, limit: number): NoteMeta[] {
  const terms = termsOf(query);
  if (!terms.length) return [];
  const ranked: { note: NoteMeta; rank: number }[] = [];
  for (const note of notes) {
    const path = fold(note.path);
    if (!hasAll(path, terms)) continue;
    const name = path.slice(path.lastIndexOf("/") + 1);
    ranked.push({ note, rank: name.startsWith(terms[0]) ? 0 : hasAll(name, terms) ? 1 : 2 });
  }
  return ranked.sort((a, b) => a.rank - b.rank || a.note.path.length - b.note.path.length).slice(0, limit).map((r) => r.note);
}

/** `reports` are the ones to look in as well, where a chat has them. */
export function findChats(chats: StoredChat[], query: string, limit: number, reports: Report[] = []): StoredChat[] {
  const terms = termsOf(query);
  if (!terms.length) return [];
  const written = new Map(reports.map((r) => [r.id, r.markdown]));
  const inTitle = chats.filter((c) => hasAll(fold(c.title), terms));
  const inText = chats.filter(
    (c) =>
      !inTitle.includes(c) &&
      hasAll(fold([...c.messages.flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : ""))), ...reportsIn(c.messages).map((id) => written.get(id) ?? "")].join(" ")), terms),
  );
  return [...inTitle, ...inText].slice(0, limit);
}

export function findReports(reports: Report[], query: string, limit: number): Report[] {
  const terms = termsOf(query);
  if (!terms.length) return [];
  return reports.filter((r) => hasAll(fold(`${r.title} ${r.question}`), terms)).slice(0, limit);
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
