/** Keeps copies of chats and reports where the user asked for them. The browser has the working copy. */

import { encryptSecret, type EncryptedBlob } from "../crypto";
import { onLocalChange, readState, writeState } from "../db";
import { unlockSecrets, updateSecrets, type Secrets } from "../secrets";
import { databaseMirror, erase, inspect, join, relock } from "./database";
import { folderMirror, vaultOverlap } from "./folder";
import { applyLocal, readLocal } from "./local";
import { keyOf, syncRecords, type Mirror, type SyncRecord } from "./sync";
import { DatabaseError, databaseName, type DatabaseConfig } from "./turso";
import type { PlaceStatus, Storage, StorageStatus } from "./types";

const FOLDER = "data-folder";
/** The sync key locked with a new passphrase, until the database has it too. */
const RELOCK = "relock";
const LAST_SYNC = { folder: "last-sync-folder", database: "last-sync-database" };
const PAUSE = 1500; // gathers changes that come close together

interface Place {
  kind: keyof typeof LAST_SYNC;
  status: PlaceStatus;
  mirror: Mirror;
  /** Throws when the place can't be used right now. */
  prepare(): Promise<void>;
  explain(err: unknown): Pick<PlaceStatus, "state" | "message">;
}
interface FolderPlace extends Place {
  handle: FileSystemDirectoryHandle;
}
interface DatabasePlace extends Place {
  cfg: DatabaseConfig;
  key: string;
  stop(): void;
}

export function createStorage({
  vault,
  getSecrets,
}: {
  vault: FileSystemDirectoryHandle;
  getSecrets: () => Secrets;
}): Storage {
  const listeners = new Set<(s: StorageStatus) => void>();
  const incoming = new Set<() => void>();
  let folder: FolderPlace | null = null;
  let database = databaseIn(getSecrets());
  let running: Promise<void> | null = null;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const status = (): StorageStatus => ({ folder: folder?.status ?? null, database: database?.status ?? null });
  const changed = () => listeners.forEach((l) => l(status()));
  function show(place: Place, next: Partial<PlaceStatus>) {
    place.status = { ...place.status, ...next };
    changed();
  }

  const loaded = (async () => {
    const [handle, folderSync, databaseSync] = await Promise.all([
      readState<FileSystemDirectoryHandle>(FOLDER),
      readState<number>(LAST_SYNC.folder),
      readState<number>(LAST_SYNC.database),
    ]);
    if (closed) return;
    if (handle) folder = folderPlace(vault, handle, folderSync ?? null);
    if (database) show(database, { lastSync: databaseSync ?? null });
    changed();
  })().catch(() => {}); // without the browser's own storage there is nothing to copy

  // ---- syncing --------------------------------------------------------------

  /** Resolves with how many records it brought in. */
  async function sync(place: Place): Promise<number> {
    const inUse = () => !closed && (place === folder || place === database);
    let applied = 0;
    try {
      await place.prepare();
      if (!inUse()) return applied;
      show(place, { state: "syncing" });
      const { records, held, unsound } = await readLocal();
      const local = records.filter((r) => place.mirror.kinds.has(r.kind));
      const theirs = await place.mirror.read(local);
      const leave = new Set([...held, ...theirs.unreadable]);
      const movable = (r: SyncRecord) => !leave.has(keyOf(r));
      const { toLocal, toMirror } = syncRecords(local.filter(movable), theirs.records.filter(movable));
      if (!inUse()) return applied;
      applied = await applyLocal(toLocal);
      if (applied) incoming.forEach((cb) => cb());
      if (!inUse()) return applied;
      const failed = await place.mirror.write(toMirror);
      const lastSync = Date.now();
      if (inUse()) await writeState(LAST_SYNC[place.kind], lastSync);
      show(place, { state: "ready", lastSync, message: leftOut(theirs.unreadable.length, failed.length + unsound) });
    } catch (err) {
      show(place, place.explain(err));
    }
    return applied;
  }

  async function syncAll() {
    await loaded;
    do {
      again = false;
      clearTimeout(timer);
      timer = undefined;
      // the database goes first, so what it brings in reaches the folder too
      if (database) await sync(database);
      if (folder && (await sync(folder)) && database) again = true;
    } while (again && !closed);
  }

  function syncNow(): Promise<void> {
    if (closed) return Promise.resolve();
    running ??= syncAll().finally(() => (running = null));
    return running;
  }

  /** For when a running sync may already be past what changed. */
  function syncAgain(): Promise<void> {
    again = true;
    return syncNow();
  }

  const page = globalThis.document as Document | undefined;
  const onShown = () => page?.visibilityState === "visible" && void syncAgain();
  page?.addEventListener("visibilitychange", onShown);
  const offLocalChange = onLocalChange(() => {
    again = true;
    timer ??= setTimeout(() => void syncNow(), PAUSE);
  });

  return {
    status,
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    onIncoming(cb) {
      incoming.add(cb);
      return () => incoming.delete(cb);
    },
    syncNow,

    // ---- folder -------------------------------------------------------------

    async connectFolder(handle) {
      const overlap = await vaultOverlap(vault, handle);
      if (overlap) throw new Error(overlap);
      await loaded;
      folder = folderPlace(vault, handle, null);
      await writeState(LAST_SYNC.folder, undefined);
      await writeState(FOLDER, undefined);
      // a folder that can't be remembered still works until askvault is closed
      await writeState(FOLDER, handle).catch(() => {});
      await syncAgain();
    },

    async reopenFolder() {
      await loaded;
      if (!folder) return false;
      const { handle } = folder;
      // never ask for permission to change the vault, even if it was the data folder before
      const allowed =
        !(await vaultOverlap(vault, handle)) && (await handle.requestPermission?.({ mode: "readwrite" })) === "granted";
      void syncAgain();
      return allowed;
    },

    async disconnectFolder() {
      await loaded;
      folder = null;
      await writeState(FOLDER, undefined);
      changed();
    },

    // ---- database -----------------------------------------------------------

    async testDatabase(cfg) {
      try {
        const found = await inspect(tidy(cfg));
        return {
          ok: true,
          message:
            found === "empty"
              ? "The connection works, and the database is ready to use."
              : "The connection works. This database already holds askvault data, and connecting adds this browser to it. It needs the same passphrase as your other browser.",
        };
      } catch (err) {
        return { ok: false, message: explainDatabase(err).message };
      }
    },

    async connectDatabase(input, passphrase) {
      const cfg = tidy(input);
      const { syncKey } = await unlockSecrets(passphrase);
      const key = await join(cfg, passphrase, syncKey);
      const secrets = await updateSecrets(passphrase, { database: cfg, syncKey: key });
      await loaded;
      await writeState(RELOCK, undefined);
      await writeState(LAST_SYNC.database, undefined);
      database?.stop();
      database = databasePlace(cfg, key);
      changed();
      void syncAgain();
      return secrets;
    },

    async disconnectDatabase(passphrase, { deleteRemote }) {
      const { database: cfg, syncKey } = await unlockSecrets(passphrase);
      if (deleteRemote && cfg) await erase(cfg);
      // the key is kept while a copy is left, so this browser can always read it again
      const secrets = await updateSecrets(passphrase, { database: undefined, syncKey: deleteRemote ? undefined : syncKey });
      database?.stop();
      database = null;
      changed();
      await writeState(RELOCK, undefined);
      return secrets;
    },

    async passphraseChanged(passphrase) {
      if (!database) return;
      const { cfg, key } = database;
      await running; // it may still be sending the lock before this one
      const locked = await encryptSecret(key, passphrase);
      await writeState(RELOCK, locked);
      await relock(cfg, key, locked);
      await writeState(RELOCK, undefined);
    },

    close() {
      closed = true;
      clearTimeout(timer);
      database?.stop();
      offLocalChange();
      page?.removeEventListener("visibilitychange", onShown);
      listeners.clear();
      incoming.clear();
    },
  };
}

// ---- the two places ---------------------------------------------------------

const SAFE = "Your chats and reports are safe in this browser.";

function folderPlace(vault: FileSystemDirectoryHandle, handle: FileSystemDirectoryHandle, lastSync: number | null): FolderPlace {
  return {
    kind: "folder",
    handle,
    status: { name: handle.name, state: "ready", lastSync },
    mirror: folderMirror(handle),
    async prepare() {
      // checked every time, because the vault can change after the folder was chosen
      const overlap = await vaultOverlap(vault, handle);
      if (overlap) throw new Refused(overlap);
      if ((await handle.queryPermission?.({ mode: "readwrite" })) !== "granted")
        throw Object.assign(new Error(), { name: "NotAllowedError" });
    },
    explain(err) {
      if (err instanceof Refused) return { state: "error", message: err.message };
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

class Refused extends Error {}

const databaseIn = ({ database, syncKey }: Secrets) => (database && syncKey ? databasePlace(database, syncKey) : null);

function databasePlace(cfg: DatabaseConfig, key: string): DatabasePlace {
  const stopper = new AbortController();
  return {
    kind: "database",
    cfg,
    key,
    stop: () => stopper.abort(),
    status: { name: databaseName(cfg.url), state: "ready", lastSync: null },
    mirror: databaseMirror(cfg, key, stopper.signal),
    async prepare() {
      const locked = await readState<EncryptedBlob>(RELOCK);
      if (!locked) return;
      await relock(cfg, key, locked, stopper.signal);
      await writeState(RELOCK, undefined);
    },
    explain: explainDatabase,
  };
}

function explainDatabase(err: unknown): { state: "error"; message: string } {
  const message = err instanceof DatabaseError ? err.message : "The database gave an answer askvault doesn't understand. Try again in a minute.";
  return { state: "error", message };
}

const tidy = ({ url, token }: DatabaseConfig): DatabaseConfig => ({ url: url.trim(), token: token.trim() });

function leftOut(unread: number, unsaved: number): string | undefined {
  const items = (n: number) => (n === 1 ? "1 item" : `${n} items`);
  const parts = [
    unread && `${items(unread)} there couldn't be read, so nothing was changed about ${unread === 1 ? "it" : "them"}.`,
    unsaved && `${items(unsaved)} couldn't be saved there.`,
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : undefined;
}
