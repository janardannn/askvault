/**
 * Learning while an answer is being written: from the notes that were opened
 * for it, and from no others in the vault. One answer after another, so that
 * each reading knows what the one before it taught.
 */

import type { UIMessage } from "ai";
import { sourcesOf } from "@/app/lib/sources";
import type { NoteIndex } from "@/app/lib/note-index";
import { ensureCatalog } from "../catalog";
import type { Report } from "../analysis/types";
import { attachedIn } from "../attach/send";
import { fingerprintOf } from "../fingerprint";
import { NOT_KEPT } from "../keep-shapes";
import { getSettings } from "../settings";
import type { Memory } from "./memory";
import { BATCH, learnFromNotes, type NoteToLearn, type Teacher } from "./teach";
import { isFree } from "./teacher";
import { inTurn, LONGEST_SAVE, wordsFor } from "./turns";

/** Of the notes behind one answer, in characters. */
export const MOST = 10 * BATCH;
/** A free model allows only so many requests a day, and the answers need them. */
export const MOST_FREE = 2 * BATCH;
/** This much is worth a request before the answer is done. */
const ENOUGH = BATCH / 2;

/** A part of a note that was opened. `key` stands for it as long as the answer is written. */
export interface Opened {
  key: string;
  path: string;
  text: string;
  modified?: number;
}

export interface Reading {
  /** What the person asked. */
  question: string;
  opened: Opened[];
  /** The model that answers. */
  model: string;
  isOver: boolean;
}

export interface AlongState {
  learning: boolean;
  /** Why the last try failed, in words, and which choice of model it was made with. */
  trouble: { choice?: string; text: string } | null;
}

interface Turn {
  keys: Set<string>;
  waiting: NoteToLearn[];
  size: number; // of all that was taken, in characters
}

export class Along {
  state: AlongState = { learning: false, trouble: null };
  private listeners = new Set<() => void>();
  private turns = new Map<string, Turn>();
  /** Everything that was learned from in this tab, so that a note that is opened again isn't paid for again. */
  private known = new Set<string>();
  private control = new AbortController();
  private running = 0;
  private last: Promise<void> = Promise.resolve();

  constructor(
    private memory: Memory,
    private teacher: (signal: AbortSignal, model: string) => Teacher,
    private isLeftOut: (path: string) => boolean,
  ) {}

  onChange = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  };

  /** Hears about an answer as often as it likes, with all that was opened for it so far. */
  read(id: string, { question, opened, model, isOver }: Reading): void {
    if (this.control.signal.aborted) return;
    const turn = this.turns.get(id) ?? { keys: new Set<string>(), waiting: [], size: 0 };
    this.turns.set(id, turn);
    const free = isFree(this.teacher(this.control.signal, model).model);
    for (const { key, path, text, modified } of opened) {
      if (turn.keys.has(key)) continue;
      turn.keys.add(key);
      const words = text.slice(0, Math.max(0, (free ? MOST_FREE : MOST) - turn.size));
      const mark = `${path} ${fingerprintOf(text)}`;
      if (!words.trim() || text === NOT_KEPT || this.known.has(mark)) continue;
      this.known.add(mark);
      turn.size += words.length;
      turn.waiting.push({ path, title: path.split("/").at(-1)!.replace(/\.md$/i, ""), modified, text: words });
    }
    const size = turn.waiting.reduce((sum, n) => sum + n.text.length, 0);
    if (size && (isOver || (!free && size >= ENOUGH))) this.learn(turn.waiting.splice(0), question, model);
    if (isOver) this.turns.delete(id);
  }

  /** Nothing more is sent after this. */
  close(): void {
    this.control.abort();
    this.listeners.clear();
  }

  private learn(notes: NoteToLearn[], question: string, model: string) {
    const { signal } = this.control;
    this.running++;
    this.set({ learning: true });
    this.last = this.last
      .then(() =>
        inTurn(async () => {
          signal.throwIfAborted();
          await Promise.all([this.memory.refresh(), ensureCatalog()]);
          const teacher = this.teacher(signal, model);
          const choice = getSettings().memory.model;
          const { failed, problem } = await learnFromNotes(this.memory, notes, teacher, this.isLeftOut, { question });
          this.set({ trouble: failed ? { choice, text: wordsFor(problem, teacher.model) } : null });
          await Promise.race([this.memory.save(), new Promise((done) => setTimeout(done, LONGEST_SAVE))]);
        }),
      )
      .catch((err) => {
        if (!signal.aborted) console.warn("[askvault] couldn't learn from the notes behind an answer:", err);
      })
      .finally(() => this.set({ learning: --this.running > 0 }));
  }

  private set(change: Partial<AlongState>) {
    this.state = { ...this.state, ...change };
    for (const cb of this.listeners) cb();
  }
}

const when = (date: unknown) => (typeof date === "string" && Date.parse(date)) || undefined;

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * What an answer has opened so far: what was linked to the question, and every
 * note the model read. A search also finds much that has nothing to do with the
 * question, so of that only what the answer names counts, once it is there.
 */
export function openedFor(question: UIMessage | undefined, answer: UIMessage | undefined, isOver: boolean, idx: NoteIndex | null): Opened[] {
  const linked = attachedIn(question).flatMap((p, i): Opened[] => (p?.kind === "note" && !p.elsewhere && p.text ? [{ key: `linked ${i}`, path: p.path, text: p.text, modified: when(p.modifiedAt) }] : []));
  const parts: any[] = answer?.parts ?? [];
  const read = parts.flatMap((p): Opened[] => {
    const { path, content, modifiedAt } = (p?.type === "tool-read_note" && p.state === "output-available" && p.output) || {};
    // some models give every call the same id
    return typeof path === "string" && typeof content === "string" ? [{ key: `${p.toolCallId} ${path} ${fingerprintOf(content)}`, path, text: content, modified: when(modifiedAt) }] : [];
  });
  if (!isOver) return [...linked, ...read];
  const whole = new Map<string, string>();
  for (const { path, text } of [...linked, ...read]) whole.set(path, `${whole.get(path) ?? ""}\n${text}`);
  const found = sourcesOf(parts, idx, attachedIn(question)).flatMap(({ path, cited, sections }) =>
    cited ? sections.flatMap(({ text, startLine }): Opened[] => (typeof text === "string" && !whole.get(path)?.includes(text.trim()) ? [{ key: `${path} ${startLine}`, path, text }] : [])) : [],
  );
  return [...linked, ...read, ...found];
}

/** The same for a report: what it found in each note that is read by now, with the quotes. */
export const openedForReport = ({ notes }: Report): Opened[] =>
  notes.flatMap(({ path, status, findings }) => (status === "read" && findings.length ? [{ key: path, path, text: findings.map((f) => `- ${f.claim}\n  "${f.quote}"`).join("\n") }] : []));
