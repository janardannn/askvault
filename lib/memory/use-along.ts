"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { UIMessage } from "ai";
import type { NoteIndex } from "@/app/lib/note-index";
import type { Analysis, Report } from "../analysis/types";
import type { StoredChat } from "../chats";
import { reportsIn } from "../thorough";
import { useMemory } from "../use-memory";
import { Along, openedFor, openedForReport, type AlongState } from "./along";
import type { Memory } from "./memory";
import { teacherFor } from "./teacher";

const REST: AlongState = { learning: false, trouble: null };
const nothing = () => () => {};

/** Null while nothing may be learned from notes. */
export function useAlong({ memory, on, isLeftOut }: { memory: Memory | null; on: boolean; isLeftOut: (path: string) => boolean }): { along: Along | null } & AlongState {
  const [along, setAlong] = useState<Along | null>(null);
  const leftOut = useRef(isLeftOut);
  leftOut.current = isLeftOut;
  useEffect(() => {
    if (!memory || !on) return;
    const made = new Along(memory, teacherFor, (path) => leftOut.current(path));
    setAlong(made);
    return () => {
      made.close();
      setAlong(null);
    };
  }, [memory, on]);
  const state = useSyncExternalStore(along?.onChange ?? nothing, () => along?.state ?? REST, () => REST);
  return { along, ...state };
}

/** Learns from what the answer that is being written in this chat has opened. */
export function useChatAlong({ learns, messages, busy, model, idx }: { learns: boolean; messages: UIMessage[]; busy: boolean; model: string; idx: NoteIndex | null }): void {
  const { along } = useMemory();
  const wasBusy = useRef(false);
  useEffect(() => {
    if (!busy && !wasBusy.current) return;
    wasBusy.current = busy;
    if (!along || !learns) return;
    const at = messages.map((m) => m.role).lastIndexOf("user");
    const question = messages[at];
    if (!question) return;
    const words = question.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
    along.read(question.id, { question: words, opened: openedFor(question, messages[at + 1], !busy, idx), model, isOver: !busy });
  }, [along, learns, messages, busy, model, idx]);
}

/** The same for the reports that are being read in this tab. `onMine` hears which chats they are in. */
export function useReportsAlong(along: Along | null, analysis: Analysis, chats: StoredChat[] | null, reports: Report[] | null, onMine: (chat: string) => void): void {
  const followed = useRef(new Set<string>()).current;
  useEffect(() => analysis.subscribe((r, isRunHere) => void (isRunHere && r.state === "running" && followed.add(r.id))), [analysis, followed]);
  useEffect(() => {
    for (const report of reports ?? []) {
      if (!followed.has(report.id)) continue;
      const isOver = report.state !== "running";
      if (isOver) followed.delete(report.id);
      // it has to be known that the memory may learn from its chat
      const chat = chats?.find((c) => reportsIn(c.messages).includes(report.id));
      if (chat) onMine(chat.id);
      if (!along || !chat || chat.memory === false || chat.hidden) continue;
      along.read(report.id, { question: report.question, opened: openedForReport(report), model: report.model, isOver });
    }
  }, [along, chats, reports, followed, onMine]);
}
