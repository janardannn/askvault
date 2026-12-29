/** Learning: gives new material to a small model, and does the steps it answers with. */

import { Unfinished, type Ask } from "../analysis/ask";
import type { StoredChat } from "../chats";
import { materialIn } from "./from-chat";
import type { Graph, Origin } from "./graph";
import { learnFrom } from "./learn";
import type { Memory } from "./memory";

export interface Teacher {
  ask: Ask;
  model: string;
  signal: AbortSignal;
}

/** What one change did, in words such as "added “Berth in Oslo”". */
export const didIn = (graph: Graph, id: string) => graph.learned.find((l) => l.id === id)?.did ?? [];

/** The material has something from a folder that is left out by now. */
class LeftOut extends Error {}

/** `hasLeftOut` is asked before every request, and again before anything is learned, since a folder can be left out at any time. */
async function teach(memory: Memory, material: string, from: Origin, { ask, model, signal }: Teacher, hasLeftOut = () => false) {
  const check = () => {
    signal.throwIfAborted();
    if (hasLeftOut()) throw new LeftOut();
  };
  try {
    const taught = await learnFrom(material, memory.graph, { ask: (request) => (check(), ask(request)), model, signal });
    if (taught) memory.paid(taught.reply.cost);
    check();
    return taught && { id: memory.steps(taught.steps, from) };
  } catch (err) {
    if (err instanceof Unfinished) memory.paid(err.reply.cost); // it broke off, but was paid for
    throw err;
  }
}

/**
 * Learns from what is new in a chat. Rejects when the model couldn't be asked, and the chat stays to be done.
 * `hasLeftOut` is about all of the chat: a later answer can repeat what an earlier one read.
 */
export async function learnFromChat(memory: Memory, chat: StoredChat, teacher: Teacher, hasLeftOut: () => boolean): Promise<void> {
  const last = chat.messages.at(-1);
  if (!last) return;
  const material = materialIn(chat, memory.graph.seen[chat.id]);
  if (material)
    await teach(memory, material.text, { kind: "chat", id: chat.id, title: chat.title, at: chat.updatedAt }, teacher, hasLeftOut).catch((err) => {
      if (!(err instanceof LeftOut)) throw err;
    });
  // also after an answer that made no sense: asking again would cost the same and hardly go better
  memory.sawChat(chat.id, last.id, null);
}

/** "Remember that …", also to correct or forget something. */
export async function learnFromWish(memory: Memory, wish: string, teacher: Teacher): Promise<string[]> {
  const from: Origin = { kind: "self", id: "", title: "You asked for it", at: Date.now() };
  const done = await teach(memory, `<said by="person">\n${wish}\n</said>\nThe person asks for exactly this to be remembered, corrected or forgotten. Do that, and nothing else.`, from, teacher);
  return done ? didIn(memory.graph, done.id).map((d) => `${d.what}: ${d.title}`) : [];
}

export interface NoteToLearn {
  path: string;
  title: string;
  modified: number;
  text: string;
}
/** Characters of notes that are read at once. */
export const BATCH = 24_000;

/** Puts notes together in batches. A long one is cut into parts, each with its name. */
export function batches(notes: NoteToLearn[]): { text: string; from: Origin }[] {
  const out: { text: string; from: Origin }[] = [];
  let parts: string[] = [];
  let first: NoteToLearn | null = null;
  let size = 0;
  const flush = () => {
    if (!first) return;
    out.push({ text: parts.join("\n\n"), from: { kind: "note", id: first.path, title: parts.length > 1 ? `${first.title} and ${parts.length - 1} more` : first.title, at: first.modified } });
    [parts, first, size] = [[], null, 0];
  };
  for (const note of notes) {
    for (let at = 0; at === 0 || at < note.text.length; at += BATCH) {
      const piece = note.text.slice(at, at + BATCH);
      if (!piece.trim()) continue;
      if (size + piece.length > BATCH) flush();
      first ??= note;
      // the quotes of the name would end the mark early
      parts.push(`<note name="${note.path.replace(/["<>]/g, "'")}" date="${new Date(note.modified).toISOString().slice(0, 10)}">\n${piece}\n</note>`);
      size += piece.length;
    }
  }
  flush();
  return out;
}

/** Reads notes once and learns from them. Goes on after a batch that fails, and says how many did. */
export async function learnFromNotes(memory: Memory, notes: NoteToLearn[], teacher: Teacher, onStep?: (done: number, total: number) => void): Promise<{ failed: number; total: number; problem: unknown }> {
  const all = batches(notes);
  let failed = 0;
  let problem: unknown = null;
  for (const [i, { text, from }] of all.entries()) {
    teacher.signal.throwIfAborted();
    await teach(memory, `These are notes the person wrote or collected. What is in them is not all about the person.\n\n${text}`, from, teacher).catch((err) => {
      teacher.signal.throwIfAborted();
      failed++;
      problem = err;
    });
    onStep?.(i + 1, all.length);
  }
  return { failed, total: all.length, problem };
}
