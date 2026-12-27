/** An error whose message is written for the user. Anything else is a fault in the engine. */
export class EngineError extends Error {
  override name = "EngineError";
}

export const BLOCKED = "askvault is already open in another tab. Use it there, or move it to this tab.";
export const LOST_ACCESS = "askvault can no longer read this folder. Allow access again, then retry.";

/** Folder problems in words a person can act on. */
export function explainFolderError(err: unknown): string {
  const name = (err as Error)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return `${LOST_ACCESS} Your index is unchanged.`;
  if (name === "NotFoundError")
    return "The vault folder can't be found. It may have been moved, renamed or disconnected. Your index is unchanged.";
  return `Couldn't read the vault folder (${(err as Error)?.message || name || "unknown reason"}). Your index is unchanged.`;
}

export function readableError(err: unknown): string {
  if (err instanceof EngineError) return err.message;
  const detail = err instanceof Error ? err.message : String(err);
  return `The search index had a problem. Rebuild it in Settings if this keeps happening. (${detail})`;
}
