import type { IndexStatus } from "./protocol";

/** Why the index or search by meaning stopped: words for the user, and what they are about. */
export type Trouble = Required<Pick<IndexStatus, "message" | "problem">>;

/** An error whose message is written for the user. Anything else is a fault in the engine. */
export class EngineError extends Error {
  override name = "EngineError";
  constructor(
    message: string,
    readonly problem: Trouble["problem"] = "other",
  ) {
    super(message);
  }
}

export const BLOCKED = "askvault is already open in another tab. Use it there, or move it to this tab.";
export const CHOOSE_AGAIN = "Choose the folder again to pick up changes.";
export const LOST_ACCESS = "askvault can no longer read this folder. Allow access again, then retry.";

/** What Chrome throws when a folder or file can't be read. */
const FOLDER_ERRORS = [
  "NotAllowedError", "SecurityError", "NotFoundError", "NotReadableError", "TypeMismatchError", "InvalidStateError", "AbortError", "UnknownError",
];

/** What went wrong while reading the folder into the index. Only a folder error is the folder's fault. */
export function readingTrouble(err: unknown): Trouble {
  const { name = "", message = "" } = (err ?? {}) as Partial<Error>;
  if (!FOLDER_ERRORS.includes(name)) return trouble(err);
  if (name === "NotAllowedError" || name === "SecurityError") return { message: `${LOST_ACCESS} Your index is unchanged.`, problem: "folder" };
  if (name === "NotFoundError")
    return { message: "The vault folder can't be found. It may have been moved, renamed or disconnected. Your index is unchanged.", problem: "folder" };
  return { message: `Couldn't read the vault folder (${message || name}). Your index is unchanged.`, problem: "folder" };
}

export const trouble = (err: unknown): Trouble => ({
  message: readableError(err),
  problem: err instanceof EngineError ? err.problem : "other",
});

export function readableError(err: unknown): string {
  if (err instanceof EngineError) return err.message;
  const detail = err instanceof Error ? err.message : String(err);
  return `The search index had a problem. Rebuild it in Settings if this keeps happening. (${detail})`;
}
