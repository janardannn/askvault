"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNoteIndex } from "@/app/components/chat/NoteLinks";
import { readLinks, type Read, type ReadFrom } from "./attach/resolve";
import { roomFor } from "./attach/send";
import type { Attached, Linked } from "./attach/types";
import { findModel } from "./catalog";
import { getChat } from "./chats";
import { cachedContextLength } from "./context";
import { getReport } from "./reports";
import { excludedAnywhere, excludedIn, useSettings } from "./settings";
import { useCatalog } from "./use-catalog";
import { useWorkspace } from "./use-workspace";

export interface LinkedNow {
  /** One per link, by key. Missing while it is being read. */
  read: Map<string, Read>;
  /** Everything that would be sent, in order. */
  attached: Attached[];
  tokens: number;
  /** US dollars at the model's price, or null when it isn't known. */
  cost: number | null;
  reading: boolean;
  /** Pictures are linked, and the model can't look at them. */
  blind: boolean;
  /** Reads everything again, for sending. Rejects with an error written for the person. */
  prepare: () => Promise<Attached[]>;
}

/** How long the links have to stay the same before they are read. */
const PAUSE = 250;

/** What to read, and how. A new one means reading again. */
interface Job {
  links: Linked[];
  from: ReadFrom;
}

/** Reads the links while the person writes, shortly after they stop changing. */
export function useLinked(links: Linked[], model: string): LinkedNow {
  const { engine, files, vaultId } = useWorkspace();
  const idx = useNoteIndex();
  const settings = useSettings();
  const { space } = settings.chat;
  const leftOut = excludedIn(settings, vaultId);
  const leftOutAnywhere = useMemo(() => excludedAnywhere(settings), [settings]);
  useCatalog(); // what a model can do is known once the list has loaded
  const known = findModel(model);
  const sees = !!known?.sees;
  const room = roomFor(cachedContextLength(model), space);

  // typing around the links gives a new list with the same links in it
  const same = JSON.stringify(links.map(({ key, token, link }) => [key, token, link.kind === "note" && !!link.more]));
  const job = useMemo<Job>(
    () => ({ links, from: { engine, files, idx, getChat, getReport, sees, room, leftOut, leftOutAnywhere, vaultId } }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [same, engine, files, idx, sees, room, leftOut, leftOutAnywhere, vaultId],
  );
  const latest = useRef(job);
  latest.current = job;

  const [done, setDone] = useState<{ job: Job; reads: Read[] } | null>(null);
  useEffect(() => {
    if (!job.links.length) return;
    const stop = new AbortController();
    const timer = setTimeout(() => {
      readLinks(job.links, job.from, stop.signal).then(
        (reads) => !stop.signal.aborted && setDone({ job, reads }),
        () => {}, // called off, because the links changed
      );
    }, PAUSE);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [job]);

  const prepare = useCallback(async () => {
    const now = latest.current;
    const reads = await readLinks(now.links, now.from);
    if (latest.current === now) setDone({ job: now, reads });
    const problem = reads.find((r) => r.problem)?.problem;
    if (problem) throw new Error(problem);
    return eachOnce(reads);
  }, []);

  return useMemo(() => {
    // what was read before stays until the new results are in
    const before = new Map(done?.reads.map((r) => [r.key, r]));
    const read = new Map(job.links.flatMap(({ key }) => (before.has(key) ? [[key, before.get(key)!]] : [])));
    const attached = eachOnce([...read.values()]);
    const seen = attached.filter((p) => sees || p.kind !== "picture");
    const tokens = seen.reduce((sum, p) => sum + p.tokens, 0);
    return {
      read,
      attached,
      tokens,
      cost: known ? (tokens * known.inCost) / 1e6 : null,
      reading: job.links.length > 0 && done?.job !== job,
      blind: seen.length < attached.length,
      prepare,
    };
  }, [job, done, sees, known, prepare]);
}

/** Every piece in order, without what comes in by two ways. */
function eachOnce(reads: Read[]): Attached[] {
  const found = new Map<string, Attached>();
  const all = reads.flatMap((r) => r.attached);
  all.forEach((piece, i) => {
    const id = idOf(piece) ?? String(i);
    const before = found.get(id);
    // one linked by hand counts for more than the same one that came along with another
    if (!before || (isAlong(before) && !isAlong(piece))) found.set(id, piece);
  });
  return [...found.values()];
}

const isAlong = (p: Attached) => "via" in p && !!p.via;

/** The same for the same piece, or null for one from outside the vault. */
function idOf(p: Attached): string | null {
  switch (p.kind) {
    case "note":
      return JSON.stringify([p.kind, p.path, p.heading, p.block, p.startLine, p.endLine, p.startLine && p.text]);
    case "group":
      return JSON.stringify([p.kind, p.filters]);
    case "chat":
    case "report":
      return JSON.stringify([p.kind, p.id]);
    default:
      return p.path ? JSON.stringify([p.kind, p.path, "page" in p && p.page]) : null;
  }
}
