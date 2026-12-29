/**
 * The index is only in memory, so every visit begins with reading all notes. Until
 * that is over it holds a part of them, and an answer from that part would sound
 * complete. So whoever looks something up waits, or says what is missing.
 */

import type { JSONValue } from "ai";
import { count } from "@/app/lib/format";
import { EngineError, readableError } from "./errors";
import type { Engine, IndexStatus } from "./protocol";

/** How long one answer waits at most. A huge vault can take minutes, and by then some notes are better than none. */
const LONGEST = 30_000;

/** Every note was read once, or the reading failed. Later changes don't count, since what was there before stays. */
const isOver = (s: IndexStatus) => s.updatedAt !== null || s.state === "error";

/** Waits until the first reading is over, for `ms` at most, and gives the state of the index then. */
export async function firstReading(engine: Engine, signal?: AbortSignal, ms = LONGEST): Promise<IndexStatus> {
  signal?.throwIfAborted();
  const now = await engine.status();
  if (isOver(now)) return now;
  return new Promise((resolve, reject) => {
    const end = () => {
      off();
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    };
    const stop = () => (end(), reject(signal!.reason));
    const look = (s: IndexStatus) => isOver(s) && (end(), resolve(s));
    const timer = setTimeout(() => (end(), resolve(engine.status())), ms);
    const off = engine.onStatus(look);
    signal?.addEventListener("abort", stop);
    if (signal?.aborted) stop();
    engine.status().then(look, (err) => (end(), reject(err))); // it can have ended before anyone listened
  });
}

/** What is wrong with an index that holds only a part of the notes, in words. Null when it holds all of them. */
export function unread(s: IndexStatus): string | null {
  if (s.updatedAt !== null) return null;
  if (s.state === "error") return `Not all of the notes could be read.${s.message ? ` ${s.message}` : ""}`;
  return `The notes are still being read${s.total ? `, ${count(s.done ?? 0)} of ${count(s.total)} so far` : ""}.`;
}

/** An error without what `Patience` added to it, for a saved chat. By then it isn't true any more. */
export const withoutUnread = (error: string): string => error.replace(/ (?:The notes are still being read|Not all of the notes could be read)\b[^]*$/, "");

/** For what a person linked, where a part would be taken for all of it. Throws in words for them. */
export async function allRead(engine: Engine, signal?: AbortSignal): Promise<void> {
  const s = await firstReading(engine, signal);
  const why = unread(s);
  if (!why) return;
  throw new EngineError(s.state === "error" ? why : `${why.slice(0, -1)}, so it isn't known yet which ones you linked. Try again in a moment.`);
}

/** The part of a tool call that is needed here. */
interface Call {
  toolCallId: string;
  abortSignal?: AbortSignal;
}

/** How the tools of a chat wait. What an answer had to do without is told to the model with the result, and isn't part of what the tool returns. */
export class Patience {
  private until: number | null = null;
  private readonly said = new Map<string, string>(); // by call, since a result has to be sent in the same words again

  constructor(private readonly engine: Engine) {}

  /** The next answer may wait as long again. */
  renew() {
    this.until = null;
  }

  /** What to tell the model when a part of the notes is all there is, or null. All steps of an answer share the time. */
  async wait(signal?: AbortSignal): Promise<string | null> {
    this.until ??= Date.now() + LONGEST;
    const s = await firstReading(this.engine, signal, Math.max(0, this.until - Date.now()));
    const why = unread(s);
    const those = s.state === "error" ? "those that were" : "those";
    return why && `${why} This is only what is in ${those}, so there can be more. Say so in your answer, and don't say that something isn't in the notes.`;
  }

  /** Looks something up once that makes sense. */
  async run<T>({ toolCallId, abortSignal }: Call, work: () => Promise<T>): Promise<T> {
    const note = await this.wait(abortSignal);
    if (!note) return work();
    this.said.set(toolCallId, note);
    return work().catch((err) => {
      throw new EngineError(`${readableError(err)} ${note}`);
    });
  }

  async isOver(): Promise<boolean> {
    return isOver(await this.engine.status());
  }

  /** `toModelOutput` of a tool that uses `run`. */
  tell = ({ toolCallId, output }: { toolCallId: string; output: unknown }) => {
    if (typeof output === "string") return { type: "text" as const, value: output };
    const note = this.said.get(toolCallId);
    const value = !note ? (output ?? null) : Array.isArray(output) ? [{ note }, ...output] : { ...Object(output), note };
    return { type: "json" as const, value: value as JSONValue };
  };
}
