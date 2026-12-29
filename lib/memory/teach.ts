/** Learning: gives new material to the model that learns, and does the steps it answers with. */

import { Unfinished, type Ask } from "../analysis/ask";
import { labelFor } from "../catalog";
import type { StoredChat } from "../chats";
import { catchUp, excludedAnywhere, getSettings } from "../settings";
import { getReport } from "../reports";
import { isWhole, reportsIn } from "../thorough";
import { markOf, materialIn, type Reports } from "./from-chat";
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

/** The model answered with something that isn't a list of steps. */
class NoSense extends Error {
  constructor(model: string) {
    super(`${labelFor(model)} gave an answer that can’t be used.`);
  }
}

/** Resolves with the id of what was learned. `hasLeftOut` is asked before every request, and again before anything is learned, since a folder can be left out at any time. */
async function teach(memory: Memory, material: string, from: Origin, { ask, model, signal }: Teacher, hasLeftOut = () => false): Promise<string> {
  const check = () => {
    signal.throwIfAborted();
    if (hasLeftOut()) throw new LeftOut();
  };
  try {
    const { steps, reply } = await learnFrom(material, memory.graph, { ask: (request) => (check(), ask(request)), model, signal });
    memory.paid(reply.cost);
    check();
    if (!steps) throw new NoSense(model);
    return memory.steps(steps, from);
  } catch (err) {
    if (err instanceof Unfinished) memory.paid(err.reply.cost); // it broke off, but was paid for
    throw err;
  }
}

/** What the reports in a chat say, which is the answer there. */
async function reportsOf(chat: StoredChat): Promise<Reports> {
  const all = await Promise.all(reportsIn(chat.messages).map((id) => getReport(id)));
  return new Map(all.flatMap((r) => (r && isWhole(r) ? [[r.id, r.markdown]] : [])));
}

/**
 * Learns from what is new in a chat. Rejects when the model couldn't be asked, and the chat stays to be done.
 * Resolves with what went wrong when its answer was of no use.
 * `hasLeftOut` is about all of the chat: a later answer can repeat what an earlier one read.
 */
export async function learnFromChat(memory: Memory, chat: StoredChat, teacher: Teacher, hasLeftOut: () => boolean): Promise<Error | null> {
  const last = chat.messages.at(-1);
  if (!last) return null;
  let useless: Error | null = null;
  const material = materialIn(chat, memory.graph, await reportsOf(chat));
  if (material)
    await teach(memory, material.text, { kind: "chat", id: chat.id, title: chat.title, at: chat.updatedAt }, teacher, hasLeftOut).catch((err) => {
      // asking again would cost the same, and hardly go better
      if (err instanceof NoSense) useless = err;
      else if (!(err instanceof LeftOut)) throw err;
    });
  memory.sawChat(chat.id, markOf(last), null);
  return useless;
}

/** "Remember that …", also to correct or forget something. */
export async function learnFromWish(memory: Memory, wish: string, teacher: Teacher): Promise<string[]> {
  const from: Origin = { kind: "self", id: "", title: "You asked for it", at: Date.now() };
  const id = await teach(memory, `<said by="person">\n${wish}\n</said>\nThe person asks for exactly this to be remembered, corrected or forgotten. Do that, and nothing else.`, from, teacher);
  return didIn(memory.graph, id).map((d) => `${d.what}: ${d.title}`);
}

export interface NoteToLearn {
  path: string;
  title: string;
  /** Missing where nobody said. */
  modified?: number;
  text: string;
}
/** Characters of notes that are read at once. */
export const BATCH = 24_000;

/** A note, or a part of a long one, the way the model gets it. */
export interface Piece {
  note: NoteToLearn;
  text: string;
}

/** Puts notes together in batches. A long one is cut into parts, each with its name. */
export function batches(notes: NoteToLearn[]): Piece[][] {
  const out: Piece[][] = [];
  let size = 0;
  for (const note of notes) {
    for (let at = 0; at === 0 || at < note.text.length; at += BATCH) {
      const words = note.text.slice(at, at + BATCH);
      if (!words.trim()) continue;
      if (!out.length || size + words.length > BATCH) (out.push([]), (size = 0));
      // the quotes of the name would end the mark early
      out.at(-1)!.push({ note, text: `<note name="${note.path.replace(/["<>]/g, "'")}"${note.modified === undefined ? "" : ` date="${new Date(note.modified).toISOString().slice(0, 10)}"`}>\n${words}\n</note>` });
      size += words.length;
    }
  }
  return out;
}

/** The text of a batch, and where it is from. */
export function together(batch: Piece[]): { text: string; from: Origin } {
  const [{ note }] = batch;
  return { text: batch.map((p) => p.text).join("\n\n"), from: { kind: "note", id: note.path, title: batch.length > 1 ? `${note.title} and ${batch.length - 1} more` : note.title, at: note.modified ?? Date.now() } };
}

export interface FromNotes {
  /** Batches that didn't work, of how many. */
  failed: number;
  total: number;
  problem: unknown;
  /** Notes from which nothing more was learned, because their folder is left out by now. */
  leftOut: number;
}

const COLLECTED = "These are notes the person wrote or collected. What is in them is not all about the person.";
/** What was opened to answer something is mostly about that, and the rest of it matters less. */
const openedFor = (question: string) =>
  `The person asked something about their own notes, and these parts were opened to answer it. Keep what says something lasting about the person, above all what has to do with the question. Leave out what they only collected.\n<asked>\n${question.slice(0, 2_000)}\n</asked>`;

/** Whether it says the name of a folder that is left out. The notes can do without the question, so an ordinary word that looks like one counts too. */
const mentions = (text: string, folders: string[]) => {
  const words = text.toLowerCase();
  return folders.some((folder) => folder.split("/").some((name) => name.trim() && words.includes(name.trim().toLowerCase())));
};

/**
 * Reads notes once and learns from them. Goes on after a batch that fails, and says how many did.
 * What `isLeftOut` says about a path is asked again for every batch, right before it is sent and before anything is learned from it.
 */
export async function learnFromNotes(memory: Memory, notes: NoteToLearn[], teacher: Teacher, isLeftOut: (path: string) => boolean, { onStep, question }: { onStep?: (done: number, total: number) => void; /** The one they were opened for. */ question?: string } = {}): Promise<FromNotes> {
  const all = batches(notes);
  const gone = new Set<string>();
  const isGone = ({ note: { path } }: Piece) => isLeftOut(path) && !!gone.add(path);
  let failed = 0;
  let problem: unknown = null;
  for (const [i, batch] of all.entries()) {
    await catchUp(); // it can also have been left out on another device
    teacher.signal.throwIfAborted();
    let rest = batch.filter((p) => !isGone(p));
    const about = question?.trim() && !mentions(question, excludedAnywhere(getSettings())) ? openedFor(question) : COLLECTED;
    while (rest.length) {
      const { text, from } = together(rest);
      try {
        await teach(memory, `${about}\n\n${text}`, from, teacher, () => rest.some(isGone));
      } catch (err) {
        teacher.signal.throwIfAborted();
        if (err instanceof LeftOut) {
          rest = rest.filter((p) => !isGone(p)); // once more, without what was left out meanwhile
          continue;
        }
        failed++;
        problem = err;
      }
      break;
    }
    onStep?.(i + 1, all.length);
  }
  return { failed, total: all.length, problem, leftOut: gone.size };
}
