"use client";

import { createContext, useContext } from "react";
import type { Report } from "./analysis/types";

/** What the window knows for the thorough answers in its chats. */
export interface ThoroughStage {
  /** null while loading. */
  reports: Report[] | null;
  /** The answer whose notes are being chosen, and where in the side panel its list goes. */
  choosing: string | null;
  slot: HTMLElement | null;
  /** That list can be seen: the panel is open, and at that tab. */
  isListed: boolean;
  removeReport: (id: string) => void;
  /** Tells whether the card of a report can be seen in its chat. Until then it can't. */
  onScreen: (report: string, is: boolean) => void;
}

export const ThoroughContext = createContext<ThoroughStage>({ reports: null, choosing: null, slot: null, isListed: false, removeReport: () => {}, onScreen: () => {} });

export const useThorough = () => useContext(ThoroughContext);
