/** Keeps copies of chats and reports where the user asked for them. The browser has the working copy. */

import { encryptSecret, type EncryptedBlob } from "../crypto";
import { onLocalChange, readState, writeState } from "../db";
import { unlockSecrets, updateSecrets, type Secrets } from "../secrets";
import { erase, inspect, join, relock } from "./database";
import { vaultOverlap } from "./folder";
import { applyLocal, readLocal } from "./local";
import { databasePlace, explainDatabase, folderPlace, leftOut, Refused, type FolderPlace, type Place } from "./places";
import { keyOf, syncRecords, type SyncRecord } from "./sync";
import type { DatabaseConfig } from "./turso";
import type { PlaceStatus, Storage, StorageStatus } from "./types";

const FOLDER = "data-folder";
/** The sync key locked with a new passphrase, until the database has it too. */
const RELOCK = "relock";
const LAST_SYNC = { folder: "last-sync-folder", database: "last-sync-database" };
const PAUSE = 1500; // gathers changes that come close together
const TABS = "askvault-storage"; // tells other tabs which of the two places changed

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
  let database = databasePlace(getSecrets(), deliverLock);
  let running: Promise<void> | null = null;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const status = (): StorageStatus => ({ folder: folder?.status ?? null, database: database?.status ?? null });
  const changed = () => listeners.forEach((l) => l(status()));
  function show(place: Place, next: Partial<PlaceStatus>) {
    if (place.signal.aborted) return;
    place.status = { ...place.status, ...next };
    changed();
  }

  /** The folder that was chosen last, in this tab or another. */
  async function openFolder() {
    const [handle, lastSync] = await Promise.all([readState<FileSystemDirectoryHandle>(FOLDER), readState<number>(LAST_SYNC.folder)]);
    if (!closed) useFolder(handle ? folderPlace(vault, handle, lastSync ?? null) : null);
  }
  function useFolder(next: FolderPlace | null) {
    folder?.stop();
    folder = next;
    changed();
  }
  function useDatabase(next: Place | null) {
    database?.stop();
    database = next;
    changed();
  }

  const loaded = (async () => {
    await openFolder();
    const lastSync = await readState<number>(LAST_SYNC.database);
    if (database) show(database, { lastSync: lastSync ?? null });
  })().catch(() => {}); // without the browser's own storage there is nothing to copy

  const tabs = new BroadcastChannel(TABS);
  const tell = (kind: Place["kind"]) => !closed && tabs.postMessage(kind);
  tabs.onmessage = ({ data }: MessageEvent<Place["kind"]>) => {
    if (data === "folder") void openFolder().catch(() => {});
    // a new address or token can only be read with the passphrase, so it is used from the next visit
    else useDatabase(null);
  };

  // ---- syncing --------------------------------------------------------------

  /** Resolves with how many records it brought in. */
  async function sync(place: Place): Promise<number> {
    const { signal, mirror } = place;
    let applied = 0;
    try {
      await place.prepare();
      show(place, { state: "syncing" });
      const { records, held, unsound } = await ownStorage(readLocal());
      const local = records.filter((r) => mirror.kinds.has(r.kind));
      const { records: theirs, unreadable, forged = [] } = await mirror.read(local);
      const leave = new Set([...held, ...unreadable, ...forged]);
      const movable = (r: SyncRecord) => !leave.has(keyOf(r));
      const { toLocal, toMirror } = syncRecords(local.filter(movable), theirs.filter(movable));
      try {
        for (const record of toLocal) {
          signal.throwIfAborted();
          if (await ownStorage(applyLocal(record))) applied++;
        }
      } finally {
        if (applied) incoming.forEach((cb) => cb());
      }
      signal.throwIfAborted();
      const failed = await mirror.write(toMirror);
      signal.throwIfAborted();
      const lastSync = Date.now();
      await writeState(LAST_SYNC[place.kind], lastSync).catch(() => {}); // only shown, so no reason to fail
      const message = leftOut({ unread: unreadable.length, unsaved: failed.length + unsound, forged: forged.length });
      show(place, { state: "ready", lastSync, message });
    } catch (err) {
      show(place, err instanceof Refused ? { state: "error", message: err.message } : place.explain(err));
    }
    return applied;
  }

  async function syncAll() {
    await loaded;
    try {
      do {
        again = false;
        clearTimeout(timer);
        timer = undefined;
        // the database goes first, so what it brings in reaches the folder too
        if (database) await sync(database);
        if (folder && (await sync(folder)) && database) again = true;
      } while (again && !closed);
    } finally {
      running = null; // at once, or a request made now would join a sync that is already over
    }
  }

  function syncNow(): Promise<void> {
    if (closed) return Promise.resolve();
    return (running ??= syncAll());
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

  // ---- the lock on the database's key ---------------------------------------

  let locking: Promise<unknown> = Promise.resolve();
  /** One at a time, so an older lock can never land on top of a newer one. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = locking.then(work);
    locking = done.catch(() => {});
    return done;
  }

  function deliverLock(cfg: DatabaseConfig, key: string, signal?: AbortSignal): Promise<void> {
    const waiting = () => ownStorage(readState<EncryptedBlob>(RELOCK));
    return inTurn(async () => {
      for (let locked = await waiting(); locked; ) {
        await relock(cfg, key, locked, signal);
        const now = await waiting();
        if (now?.ciphertext === locked.ciphertext) return ownStorage(writeState(RELOCK, undefined));
        locked = now; // the passphrase changed again meanwhile
      }
    });
  }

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
      useFolder(folderPlace(vault, handle, null));
      await writeState(LAST_SYNC.folder, undefined);
      await writeState(FOLDER, undefined);
      // a folder that can't be remembered still works until askvault is closed
      await writeState(FOLDER, handle).catch(() => {});
      tell("folder");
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
      useFolder(null);
      await writeState(FOLDER, undefined);
      tell("folder");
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
      const secrets = await inTurn(async () => {
        const key = await join(cfg, passphrase, syncKey);
        await writeState(RELOCK, undefined);
        return updateSecrets(passphrase, { database: cfg, syncKey: key });
      });
      await loaded;
      await writeState(LAST_SYNC.database, undefined);
      tell("database");
      useDatabase(databasePlace(secrets, deliverLock));
      void syncAgain();
      return secrets;
    },

    async disconnectDatabase(passphrase, { deleteRemote }) {
      const { database: cfg, syncKey } = await unlockSecrets(passphrase);
      if (deleteRemote && cfg) await erase(cfg);
      // the key is kept while a copy is left, so this browser can always read it again
      const secrets = await updateSecrets(passphrase, { database: undefined, syncKey: deleteRemote ? undefined : syncKey });
      useDatabase(null);
      tell("database");
      await writeState(RELOCK, undefined);
      return secrets;
    },

    async passphraseChanged(passphrase) {
      // another tab may have connected the database since this one was opened
      const { database: cfg, syncKey } = await unlockSecrets(passphrase);
      if (!cfg || !syncKey) return;
      await writeState(RELOCK, await encryptSecret(syncKey, passphrase));
      await deliverLock(cfg, syncKey);
    },

    close() {
      closed = true;
      clearTimeout(timer);
      folder?.stop();
      database?.stop();
      tabs.close();
      offLocalChange();
      page?.removeEventListener("visibilitychange", onShown);
      listeners.clear();
      incoming.clear();
    },
  };
}

/** The browser's own storage has trouble of its own, and it must not be blamed on a folder or database. */
function ownStorage<T>(work: Promise<T>): Promise<T> {
  return work.catch((err: Error) => {
    throw new Refused(`askvault couldn't use what is saved in this browser (${err?.message || err?.name}). Nothing more was copied. Check that your disk isn't full, then reload.`);
  });
}

const tidy = ({ url, token }: DatabaseConfig): DatabaseConfig => ({ url: url.trim(), token: token.trim() });
