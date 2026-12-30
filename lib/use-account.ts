"use client";

import { createContext, useCallback, useContext, useMemo } from "react";
import type { Me } from "./api";

/** The person who is signed in, and what changes for the whole page. */
export interface Account {
  me: Me;
  /** Something about the account was changed here. */
  onMe: (me: Me) => void;
  /** What went wrong at OpenRouter on the way back from there, until the key changes. */
  keyProblem: string | null;
  /*
   * The next three save what is still on its way first, and ask about what can't be saved.
   * They resolve with false when the person stays. When `first`, which runs after that,
   * fails, they reject and everything goes on as before.
   */
  /** Goes to this address. */
  leaveFor: (url: string) => Promise<boolean>;
  /** Loads everything anew. For another database. */
  startAgain: (first?: () => Promise<unknown>) => Promise<boolean>;
  signOut: (first?: () => Promise<unknown>) => Promise<boolean>;
  /** The account was deleted, so there is nothing left to save. */
  onDeleted: () => void;
  /** Everything that a forgotten passphrase had locked was deleted. Loads everything anew, since it is still on the screen. */
  onStartedOver: () => void;
}

export const AccountContext = createContext<Account | null>(null);

export function useAccount(): Account {
  const account = useContext(AccountContext);
  if (!account) throw new Error("useAccount needs somebody who is signed in");
  return account;
}

/** How long signing in with Google counts as proof of who is there. */
const JUST_NOW = 15 * 60_000;
/** Says, whenever it is asked, whether this person signed in a moment ago. */
export function useJustSignedIn(me: Me): () => boolean {
  const until = useMemo(() => (me.person?.signedInFor === undefined ? 0 : Date.now() + JUST_NOW - me.person.signedInFor), [me]);
  return useCallback(() => Date.now() < until, [until]);
}
