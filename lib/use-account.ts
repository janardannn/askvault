"use client";

import { createContext, useContext } from "react";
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
}

export const AccountContext = createContext<Account | null>(null);

export function useAccount(): Account {
  const account = useContext(AccountContext);
  if (!account) throw new Error("useAccount needs somebody who is signed in");
  return account;
}
