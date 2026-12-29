"use client";

import { createContext, useContext } from "react";
import type { AnswerFormat, Link, Linked } from "./attach/types";
import type { Filters } from "./engine/protocol";

export type SettingsSection = "account" | "key" | "starts" | "models" | "vault" | "search" | "storage" | "assistant" | "memory" | "passphrase" | "prompts" | "advanced" | "usage";
export type Mode = "ask" | "thorough";

/** A note, and the place in it to show. */
export interface NoteTarget {
  path: string;
  startLine?: number;
  endLine?: number;
  heading?: string;
}

/** What any part of the workspace can ask the rest to do. */
export interface Actions {
  newChat: () => void;
  /** The same for a hidden one, see lib/hidden.ts. */
  newHidden: () => void;
  /** Switches the message box to Thorough. */
  goThorough: () => void;
  openChat: (id: string) => void;
  /** Opens the chat a report belongs to, at the report. */
  openReport: (id: string) => void;
  /** Shows a report over the whole window, or the chat again. */
  readWide: (report: string | null) => void;
  /** Opens the list of notes for the plan in this message, in the side panel. */
  chooseNotes: (message: string | null) => void;
  openNote: (note: NoteTarget) => void;
  /** Shows the memory in place of the chat, at one entry if there is one. */
  openMemory: (entry?: string) => void;
  /** Puts the text in the message box, ready to edit and send. */
  draft: (text: string, opts?: { mode?: Mode; filters?: Filters; links?: Linked[] }) => void;
  /** Adds links to the message box, and leaves what is typed there. */
  attach: (...links: Link[]) => void;
  /** Puts an earlier question back in the message box. Sending it replaces that question and everything after it. */
  edit: (question: { id: string; text: string; links: Linked[]; only?: boolean; format?: AnswerFormat; web?: boolean; filters: Filters; mode?: Mode }) => void;
  setFilters: (filters: Filters) => void;
  toggleTag: (tag: string) => void;
  openSettings: (section: SettingsSection) => void;
  openAbout: () => void;
  /** Asks which notes to open: a folder, a saved copy, or none. */
  openNotes: () => void;
}

export const ActionsContext = createContext<Actions | null>(null);

export function useActions(): Actions {
  const actions = useContext(ActionsContext);
  if (!actions) throw new Error("useActions needs the workspace around it");
  return actions;
}
