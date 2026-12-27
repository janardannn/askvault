/** The two places copies are kept: a folder and a database. What each needs, and how its trouble is explained. */

import type { Secrets } from "../secrets";
import { databaseMirror } from "./database";
import { folderMirror, vaultOverlap } from "./folder";
import type { Mirror } from "./sync";
import { DatabaseError, databaseName, type DatabaseConfig } from "./turso";
import type { PlaceStatus } from "./types";

export interface Place {
  kind: "folder" | "database";
  status: PlaceStatus;
  mirror: Mirror;
  /** Aborted once the place isn't used any more. A sync that is under way then stops. */
  signal: AbortSignal;
  stop(): void;
  /** Throws when the place can't be used right now. */
  prepare(): Promise<void>;
  explain(err: unknown): Pick<PlaceStatus, "state" | "message">;
}
export interface FolderPlace extends Place {
  handle: FileSystemDirectoryHandle;
}

/** A problem whose message is written for the user, whichever place it stopped. */
export class Refused extends Error {}

const SAFE = "Your chats and reports are safe in this browser.";

export function folderPlace(vault: FileSystemDirectoryHandle, handle: FileSystemDirectoryHandle, lastSync: number | null): FolderPlace {
  const { signal, stop } = stopper();
  return {
    kind: "folder",
    handle,
    signal,
    stop,
    status: { name: handle.name, state: "ready", lastSync },
    mirror: folderMirror(handle, signal),
    async prepare() {
      // checked every time, because the vault can change after the folder was chosen
      const overlap = await vaultOverlap(vault, handle);
      if (overlap) throw new Refused(overlap);
      if ((await handle.queryPermission?.({ mode: "readwrite" })) !== "granted")
        throw Object.assign(new Error(), { name: "NotAllowedError" });
    },
    explain(err) {
      switch ((err as Error)?.name) {
        case "NotAllowedError":
          return { state: "needs-permission", message: "Chrome needs your permission to save to this folder again." };
        case "NotFoundError":
          return { state: "error", message: `This folder can't be found. It may have been moved, renamed or deleted, or its drive isn't connected. ${SAFE}` };
        case "QuotaExceededError":
          return { state: "error", message: `There isn't enough space left to save to this folder. ${SAFE}` };
        default:
          return { state: "error", message: `Something went wrong while saving to this folder. ${SAFE}` };
      }
    },
  };
}

/** `prepare` gives the database a lock that hasn't reached it yet. */
export function databasePlace(
  { database, syncKey }: Pick<Secrets, "database" | "syncKey">,
  prepare: (cfg: DatabaseConfig, key: string, signal: AbortSignal) => Promise<void>,
): Place | null {
  if (!database || !syncKey) return null;
  const { signal, stop } = stopper();
  return {
    kind: "database",
    signal,
    stop,
    status: { name: databaseName(database.url), state: "ready", lastSync: null },
    mirror: databaseMirror(database, syncKey, signal),
    prepare: () => prepare(database, syncKey, signal),
    explain: explainDatabase,
  };
}

export function explainDatabase(err: unknown): { state: "error"; message: string } {
  const message = err instanceof DatabaseError ? err.message : "The database gave an answer askvault doesn't understand. Try again in a minute.";
  return { state: "error", message };
}

function stopper() {
  const controller = new AbortController();
  return { signal: controller.signal, stop: () => controller.abort() };
}

/** What a sync that worked still has to mention. */
export function leftOut({ unread, unsaved, forged }: { unread: number; unsaved: number; forged: number }): string | undefined {
  const items = (n: number) => (n === 1 ? "1 item" : `${n} items`);
  const parts = [
    unread && `${items(unread)} there couldn't be read, so nothing was changed about ${unread === 1 ? "it" : "them"}.`,
    unsaved && `${items(unsaved)} couldn't be saved there.`,
    forged && (forged === 1 ? "1 deletion there wasn't made by your devices, so it was ignored." : `${forged} deletions there weren't made by your devices, so they were ignored.`),
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : undefined;
}
