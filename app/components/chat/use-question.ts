"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { NoteIndex } from "@/app/lib/note-index";
import { linksInText } from "@/lib/attach/links";
import type { AnswerFormat, Linked } from "@/lib/attach/types";
import type { Facets, Filters } from "@/lib/engine/protocol";
import type { Mode } from "@/lib/use-actions";
import type { Draft } from "./Composer";

/** What is being written. */
export interface Question {
  text: string;
  /** Links from the list, also ones whose text is gone, so that Cmd+Z brings them back. And links without any text. */
  chosen: Linked[];
  /** Keys of the notes that take the notes they link to along. */
  more: ReadonlySet<string>;
  only: boolean;
  /** A prompt was put in, so {{…}} is a blank to fill in and not just text. */
  prompt?: boolean;
  format?: AnswerFormat;
  /** The assistant may search the web. Stays on for the next questions in the chat. */
  web?: boolean;
  /** The earlier question that is being edited. */
  replaces?: string;
}

export const EMPTY: Question = { text: "", chosen: [], more: new Set(), only: false };

interface Before {
  question: Question;
  filters: Filters;
  mode: Mode;
}

/** What is in a chat's message box, for when that chat is closed and opened again. */
export interface Unsent {
  question: Question;
  filters: Filters;
  mode: Mode;
  /** What was there before an earlier question was edited. */
  before: Before | null;
}

/**
 * The text of a link can be gone while the link is still held for Cmd+Z, so that alone is nothing to keep.
 * The switch for the web is, when it isn't what the last question had, or what a new chat starts with.
 */
const isEmpty = ({ text, chosen, only, format, replaces, web = false }: Question, webBefore = false, usual?: AnswerFormat) =>
  !text && !only && format === usual && !replaces && web === webBefore && chosen.every((c) => c.token);

/** The same file twice has another random id each time. */
function isSame(a: Linked, b: Linked): boolean {
  if (a.link.kind !== "dropped" || b.link.kind !== "dropped") return a.key === b.key;
  const [x, y] = [a.link.file, b.link.file];
  return x.name === y.name && x.size === y.size && x.lastModified === y.lastModified;
}

export function addLinks(question: Question, links: Linked[]): Question {
  let chosen = question.chosen;
  for (const link of links) {
    const known = (c: Linked) => c.token === link.token && isSame(c, link);
    // two chats can have the same title, and the text then means the one that was chosen last
    if (link.token) chosen = chosen.filter((c) => !known(c));
    if (!chosen.some(known)) chosen = [...chosen, link];
  }
  return { ...question, chosen, more: new Set([...question.more, ...withMore(links)]) };
}

const withMore = (links: Linked[]) => links.flatMap(({ key, link }) => (link.kind === "note" && link.more ? [key] : []));

/** What the question links to now: in the order of the text, then what only shows above it. */
export function linksNow({ text, chosen, more }: Question, idx: NoteIndex | null, facets: Facets): Linked[] {
  const found = new Map<string, Linked>();
  for (const l of [...linksInText(text, chosen.filter((c) => c.token), idx, facets), ...chosen.filter((c) => !c.token)])
    if (!found.has(l.key)) found.set(l.key, l.link.kind === "note" ? { ...l, link: { ...l.link, more: more.has(l.key) || undefined } } : l);
  return [...found.values()];
}

// a draft is for the chat in front when it was made, not for one that is opened later
const used = new WeakSet<Draft>();

interface Around {
  draft: Draft | null;
  idx: NoteIndex | null;
  facets: Facets;
  filters: Filters;
  /** Of the chat in front, which is this one when it is `active`. */
  mode: Mode;
  active: boolean;
  /** What was in the box when this chat was closed. */
  unsent?: Unsent;
  /** Whether the last question in this chat could use the web, or what a new chat starts with. */
  web?: boolean;
  /** Nothing was asked in this chat yet. */
  isNew: boolean;
  /** The layout of answers that is chosen in the settings. */
  format?: AnswerFormat;
  /** Gets what is in the box whenever it changes, or null when there is nothing. */
  onUnsent?: (now: Unsent | null) => void;
  /** Runs after a draft was put in. */
  onDraft: (draft: Draft) => void;
}

/** The question, what it links to, and drafts from elsewhere. */
export function useQuestion({ draft, idx, facets, filters, mode, active, unsent, web, isNew, format: usual, onUnsent, onDraft }: Around) {
  const [question, setQuestion] = useState<Question>(unsent?.question ?? { ...EMPTY, web, format: usual });
  const before = useRef(unsent?.before ?? null);
  const shown = useRef<Before>({ question, filters, mode: active ? mode : (unsent?.mode ?? "ask") });

  useEffect(() => {
    if (!draft || used.has(draft)) return;
    used.add(draft);
    const { text, links = [], only = false, format, web, replaces } = draft;
    if (text === undefined) setQuestion((q) => addLinks(q, links));
    else {
      // editing a second question still goes back to what was typed before the first
      before.current = replaces ? (before.current ?? shown.current) : null;
      setQuestion((q) => ({ text, chosen: links, more: new Set(withMore(links)), only, format: replaces ? format : (format ?? usual), web: web ?? q.web, replaces }));
    }
    onDraft(draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  // the settings count at once in a chat that is new, for what wasn't chosen there
  const last = useRef({ web, usual });
  useEffect(() => {
    const was = last.current;
    last.current = { web, usual };
    setQuestion((q) => ({ ...q, ...(isNew && !!q.web === !!was.web && { web }), ...(!q.replaces && q.format === was.usual && { format: usual }) }));
  }, [web, usual, isNew]);

  // after the effect above, which needs them as they were
  useEffect(() => {
    shown.current = { question, filters, mode: active ? mode : shown.current.mode };
    onUnsent?.(isEmpty(question, web, usual) ? null : { ...shown.current, before: before.current });
  });

  const found = useMemo(() => linksNow(question, idx, facets), [question, idx, facets]);
  // the same list while only the words around the links change, so they aren't read again
  const key = JSON.stringify(found.map((l) => [l.key, l.token, l.link.kind === "note" && l.link.more]));
  const kept = useRef({ key, links: found });
  if (kept.current.key !== key) kept.current = { key, links: found };

  return {
    question,
    links: kept.current.links,
    change: (patch: Partial<Question> | ((q: Question) => Partial<Question>)) => setQuestion((q) => ({ ...q, ...(typeof patch === "function" ? patch(q) : patch) })),
    clear: () => {
      before.current = null;
      setQuestion(({ web }) => ({ ...EMPTY, web, format: usual }));
    },
    /** Leaves the edit. Gives what there was before it. */
    back: (): Before | null => {
      const was = before.current;
      before.current = null;
      setQuestion(({ web }) => was?.question ?? { ...EMPTY, web, format: usual });
      return was;
    },
  };
}
