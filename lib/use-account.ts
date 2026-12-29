"use client";

import { createContext, useContext } from "react";
import type { Me } from "./api";

/** The person who is signed in, and what changes for the whole page. */
export interface Account {
  me: Me;
  /** Something about the account was changed here. */
  onMe: (me: Me) => void;
  /** Saves what is still on its way, then goes to this address. */
  leaveFor: (url: string) => void;
  /** Saves what is still on its way, then loads everything anew. For another database. */
  startAgain: () => void;
  signOut: () => Promise<void>;
  /** The account was deleted, so there is nothing left to save. */
  onDeleted: () => void;
}

export const AccountContext = createContext<Account | null>(null);

export function useAccount(): Account {
  const account = useContext(AccountContext);
  if (!account) throw new Error("useAccount needs somebody who is signed in");
  return account;
}
