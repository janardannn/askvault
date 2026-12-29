/** Messages between the page and the worker. */

import type { FolderSource } from "../folder";
import { readableError } from "./errors";
import type { Engine, IndexStatus } from "./protocol";

export type Method = Exclude<keyof Engine, "onStatus">;

export interface Request {
  id: number;
  method: Method;
  args: unknown[];
}
export interface Opening {
  open: { source: FolderSource; vaultId: string };
}
export type Reply = { id: number; value?: unknown; error?: string } | { status: IndexStatus };

type Served = { [M in Method]: (...args: never[]) => unknown };

/** Runs one request against the engine and always answers, with a message a person can read if it fails. */
export function serve(engine: Served, post: (reply: Reply) => void) {
  return async ({ id, method, args }: Request): Promise<void> => {
    try {
      post({ id, value: await (engine[method] as (...a: unknown[]) => unknown)(...args) });
    } catch (err) {
      post({ id, error: readableError(err) });
    }
  };
}
