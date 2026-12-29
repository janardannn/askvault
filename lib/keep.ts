/** Keeps the text of notes out of what is saved, and puts it back when a chat is opened. lib/keep-shapes.ts says what may be saved. */

import type { UIMessage } from "ai";
import { contentsOf, sourceOf } from "./attach/contents";
import { keyOf } from "./attach/links";
import { attachedSchema } from "./attach/schema";
import { ATTACHED, type Attached, type AttachedDocument, type AttachedPicture, type Link, type Linked } from "./attach/types";
import type { Engine, NotePlace } from "./engine/protocol";
import { fingerprintOf, isFingerprint, lengthIn } from "./fingerprint";
import { isInVault, LINKS, metadataWith, NOT_KEPT, PIECES, thorough, TOOLS, type Gap } from "./keep-shapes";
import { THOROUGH } from "./thorough";
import { isLeftOut } from "./vault-browser";
import type { VaultFiles } from "./vault-files";

export { NOT_KEPT };

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A picture from outside the vault. It is saved beside the chat, so it doesn't go along with every change. */
export interface PictureBeside {
  /** Its fingerprint. */
  id: string;
  url: string;
}

interface Kept {
  message: UIMessage;
  pictures: PictureBeside[];
}

// a message is never changed, only replaced, and a long chat is saved many times
const done = new WeakMap<UIMessage, Kept>();

/** The messages as they may be saved. Each text of a note becomes NOT_KEPT and `was`, its fingerprint. */
export function withoutNotes(messages: UIMessage[]): { messages: UIMessage[]; pictures: PictureBeside[] } {
  // imports weren't always checked
  const sound = (Array.isArray(messages) ? messages : []).filter((m) => (m?.role === "user" || m?.role === "assistant") && Array.isArray(m.parts));
  const kept = sound.map((m) => {
    if (!done.has(m)) done.set(m, keep(m));
    return done.get(m)!;
  });
  const pictures = new Map(kept.flatMap((k) => k.pictures).map((p) => [p.id, p]));
  return { messages: kept.map((k) => k.message), pictures: [...pictures.values()] };
}

function keep({ id, role, metadata, parts }: UIMessage): Kept {
  const pictures: PictureBeside[] = [];
  const all: unknown[] = parts;
  const kept = all.flatMap((p) => keepPart(p, pictures) ?? []);
  // an answer that never got past thinking stays in the chat, without the thoughts
  const isOnlyThoughts = !kept.some((p) => p.type !== "step-start") && all.some((p) => (p as any)?.type === "reasoning");
  const about = metadataOf(metadata);
  return { message: { id, role, ...(about !== undefined && { metadata: about }), parts: isOnlyThoughts ? [...kept, { type: "reasoning", text: "" }] : kept } as UIMessage, pictures };
}

const metadataOf = metadataWith((value) => {
  const { link, token } = Object(value) as Partial<Linked>;
  const kept = Object.hasOwn(LINKS, String(link?.kind)) ? (LINKS[link!.kind](link) as Link | undefined) : undefined;
  // the old key has the selected text in it
  return kept && { key: keyOf(kept), link: kept, ...(typeof token === "string" && { token }) };
});

function keepPart(part: any, pictures: PictureBeside[]): any {
  const type = part?.type;
  if (typeof type !== "string") return undefined;
  if (type === "text") return typeof part.text === "string" ? { type, text: part.text, ...(typeof part.state === "string" && { state: part.state }) } : undefined;
  if (type === "step-start") return { type };
  if (type === "file") return { type, mediaType: "text/plain", url: "data:," }; // from an import, and never opened. The model hears that there was one
  if (type === ATTACHED) {
    const data = attachedSchema.safeParse(part.data).success ? keepPiece(part.data, pictures) : undefined;
    return data && { type, data };
  }
  if (type === THOROUGH) {
    const data = thorough(part.data);
    return data && { type, data };
  }
  if (type.startsWith("tool-") || type === "dynamic-tool") return keepStep(part);
  return undefined;
}

function keepPiece(piece: Attached, pictures: PictureBeside[]): unknown {
  const kept = PIECES[piece.kind](piece) as Record<string, unknown> | undefined;
  if (!kept || piece.kind !== "picture") return kept;
  if (piece.url === undefined) return { ...kept, was: piece.was };
  if (isInVault(piece)) return { ...kept, was: isFingerprint(piece.source) ? piece.source : fingerprintOf(piece.url) };
  const id = fingerprintOf(piece.url);
  pictures.push({ id, url: piece.url });
  return { ...kept, was: id };
}

const STATES = ["input-streaming", "input-available", "output-available", "output-error"];

function keepStep({ type, toolName, toolCallId, state: was, input, output, errorText }: any) {
  const name = type === "dynamic-tool" ? toolName : type.slice("tool-".length);
  if (typeof name !== "string" || !/^[\w-]{1,64}$/.test(name)) return undefined;
  const state = STATES.includes(was) ? was : "output-error";
  const step = { type, ...(type === "dynamic-tool" && { toolName: name }), toolCallId: String(toolCallId), state };
  const tool = Object.hasOwn(TOOLS, name) ? TOOLS[name] : null;
  const asked = tool?.input(input) ?? {};
  if (state === "output-available") {
    if (!tool) return { ...step, input: {}, output: NOT_KEPT };
    const result = tool.output(output);
    return result === undefined ? { ...step, state: "output-error", input: asked, errorText: NOT_KEPT } : { ...step, input: asked, output: result };
  }
  return { ...step, input: asked, ...(state === "output-error" && { errorText: tool?.error(errorText) ?? NOT_KEPT }) };
}

// ---- putting it back ----------------------------------------------------------

export interface Sources {
  engine: Pick<Engine, "recall">;
  files: Pick<VaultFiles, "open">;
  /** A picture from outside the vault, by its fingerprint. */
  picture: (id: string) => Promise<string | null>;
  /** The folders to stay out of. Throws while the settings aren't loaded. */
  leftOut: () => string[];
}

interface Missing {
  notes: Gap[];
  files: ((AttachedDocument | AttachedPicture) & { path: string })[];
  pictures: AttachedPicture[];
}

const isMissing = ({ holder, field }: Gap) => holder?.[field] === NOT_KEPT && isFingerprint(holder.was);

/** Everything in a message that was taken out and has a fingerprint to find it by. */
function missingIn(message: UIMessage): Missing {
  const missing: Missing = { notes: [], files: [], pictures: [] };
  for (const part of (Array.isArray(message?.parts) ? message.parts : []) as any[]) {
    if (part?.type === ATTACHED && part.data) lookAt(part.data, missing);
    else if (part?.state === "output-available" && typeof part.type === "string") {
      const name = part.type.slice("tool-".length);
      if (Object.hasOwn(TOOLS, name)) missing.notes.push(...(TOOLS[name].gaps?.(part.output, part.input) ?? []).filter(isMissing));
    }
  }
  const { links } = Object(message?.metadata) as { links?: Linked[] };
  for (const { link } of Array.isArray(links) ? links : [])
    if (link?.kind === "lines" && !link.elsewhere) missing.notes.push(...[{ holder: link, field: "text", place: link }].filter(isMissing));
  return missing;
}

function lookAt(piece: Attached, { notes, files, pictures }: Missing) {
  if (piece.kind === "note") {
    // from a vault that isn't open, where this one has nothing to say
    if (!piece.elsewhere) notes.push(...[{ holder: piece, field: "text", place: piece }].filter(isMissing));
    return;
  }
  if (piece.kind !== "document" && piece.kind !== "picture") return;
  const isGone = piece.kind === "document" ? piece.text === NOT_KEPT : piece.url === undefined;
  if (!isGone || !isFingerprint(piece.was)) return;
  if (piece.path !== undefined) files.push(piece as Missing["files"][number]);
  else if (piece.kind === "picture" && !isInVault(piece)) pictures.push(piece);
}

const isWhole = ({ notes, files, pictures }: Missing) => !notes.length && !files.length && !pictures.length;

/** Puts back what still is as it was. The same array when there was nothing to do. */
export function withNotes(messages: UIMessage[], from: Sources): Promise<UIMessage[]> {
  return filled(messages, async ({ notes, files, pictures }) => {
    const leftOut = inFolders(from);
    const open = notes.filter(({ place }) => !leftOut(place.path));
    const found = await Promise.all([
      recalled(open, from.engine),
      ...files.filter(({ path }) => !leftOut(path)).map(async (piece) => put(piece, await fromFile(piece, from.files as VaultFiles).catch(() => null))),
      ...pictures.map(async (piece) => put(piece, await from.picture(piece.was!).catch(() => null))),
    ]);
    return found.some(Boolean);
  });
}

/** Only the pictures from outside the vault, for a file to keep. Rejects when one can't be loaded, or it would be missing without a word. */
export const withPictures = (messages: UIMessage[], picture: Sources["picture"]): Promise<UIMessage[]> =>
  filled(messages, async ({ pictures }) => (await Promise.all(pictures.map(async (piece) => put(piece, await picture(piece.was!))))).some(Boolean));

/** Works on a copy of every message that lacks something. `work` says whether it could put anything back. */
async function filled(messages: UIMessage[], work: (missing: Missing) => Promise<boolean>): Promise<UIMessage[]> {
  const result = await Promise.all(
    messages.map(async (message) => {
      if (isWhole(missingIn(message))) return message;
      const copy = structuredClone(message);
      if (!(await work(missingIn(copy)))) return message;
      // the key of a selection has its text in it
      for (const linked of (copy.metadata as { links?: Linked[] } | undefined)?.links ?? []) linked.key = keyOf(linked.link);
      return copy;
    }),
  );
  return result.some((m, i) => m !== messages[i]) ? result : messages;
}

function inFolders(from: Sources): (path: string) => boolean {
  try {
    const folders = from.leftOut();
    return (path) => typeof path !== "string" || isLeftOut(path, folders);
  } catch {
    return () => true; // which ones isn't known, and that isn't the same as none
  }
}

async function recalled(gaps: Gap[], engine: Sources["engine"]): Promise<boolean> {
  if (!gaps.length) return false;
  const places = gaps.map(({ holder, place: { path, startLine, endLine, heading, page } }): NotePlace => ({ path, startLine, endLine, heading, page, was: holder.was }));
  const texts = await engine.recall(places).catch(() => []);
  gaps.forEach(({ holder, field }, i) => {
    const text = texts[i];
    if (typeof text !== "string") return;
    holder[field] = text;
    delete holder.was;
    if (holder.heading === "") holder.heading = headingOf(text);
  });
  return texts.some((t) => typeof t === "string");
}

/** The heading a found section starts with. The ones above it aren't in its text. */
const headingOf = (text: string) => /^(?:---\n[^]*?\n---\n)?\s*? {0,3}#{1,6}[ \t]+([^\n]+?)[ \t]*#*(?:\n|$)/.exec(text)?.[1] ?? "";

function put(piece: AttachedDocument | AttachedPicture, found: string | null): boolean {
  if (found === null) return false;
  if (piece.kind === "document") piece.text = found;
  else piece.url = found;
  delete piece.was;
  return true;
}

async function fromFile(piece: Missing["files"][number], files: VaultFiles): Promise<string | null> {
  const { path, was = "" } = piece;
  const [file, name, at] = [await files.open(path), path.split("/").at(-1)!, { files, path }];
  if (piece.kind === "document") {
    const start = (await contentsOf(file, name, false, at)).text?.slice(0, lengthIn(was) ?? 0);
    return start !== undefined && fingerprintOf(start) === was ? start : null;
  }
  if (piece.source && (await sourceOf(file, at)) !== was) return null;
  const url = (await contentsOf(file, name, true, at)).pictures.find((p) => p.page === piece.page)?.url;
  return url && (piece.source || fingerprintOf(url) === was) ? url : null;
}

/** Without the fingerprints of what couldn't be put back, which mean nothing to a model. */
export function withoutMarks(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => {
    if (message.role !== "assistant" || !missingIn(message).notes.length) return message;
    const copy = structuredClone(message);
    for (const { holder } of missingIn(copy).notes) delete holder.was;
    return copy;
  });
}
