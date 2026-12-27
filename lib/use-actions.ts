"use client";

import { createContext, useContext } from "react";
import type { Scope } from "./analysis/types";
import type { AnswerFormat, Link, Linked } from "./attach/types";
import type { Filters } from "./engine/protocol";

export type SettingsSection = "key" | "models" | "vault" | "search" | "storage" | "assistant" | "prompts" | "advanced" | "reset";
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
  newAnalysis: () => void;
  openChat: (id: string) => void;
  openReport: (id: string) => void;
  openNote: (note: NoteTarget) => void;
  /** Puts the text in the message box, ready to edit and send. */
  draft: (text: string, opts?: { mode?: Mode; filters?: Filters; links?: Linked[] }) => void;
  /** Adds links to the message box, and leaves what is typed there. */
  attach: (...links: Link[]) => void;
  /** Puts an earlier question back in the message box. Sending it replaces that question and everything after it. */
  edit: (question: { id: string; text: string; links: Linked[]; only?: boolean; format?: AnswerFormat; filters: Filters }) => void;
  review: (question: string, scope: Scope) => void;
  setFilters: (filters: Filters) => void;
  toggleTag: (tag: string) => void;
  openSettings: (section: SettingsSection) => void;
  openAbout: () => void;
}

export const ActionsContext = createContext<Actions | null>(null);

export function useActions(): Actions {
  const actions = useContext(ActionsContext);
  if (!actions) throw new Error("useActions needs the workspace around it");
  return actions;
}
