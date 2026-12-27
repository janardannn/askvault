/** Copies of chats and reports in places the user owns. The browser keeps the working copy. */

import type { Secrets } from "../secrets";

export interface PlaceStatus {
  name: string; // folder name or database host
  state: "ready" | "syncing" | "needs-permission" | "error";
  lastSync: number | null;
  message?: string; // written for the user
}

export interface StorageStatus {
  folder: PlaceStatus | null;
  database: PlaceStatus | null;
}

export interface Storage {
  status(): StorageStatus;
  subscribe(cb: (s: StorageStatus) => void): () => void;

  /** Refuses the vault, a folder inside it, and a folder that contains it. */
  connectFolder(handle: FileSystemDirectoryHandle): Promise<void>;
  /** Chrome may ask again after a restart. Must run from a click. */
  reopenFolder(): Promise<boolean>;
  disconnectFolder(): Promise<void>; // files stay where they are

  testDatabase(cfg: { url: string; token: string }): Promise<{ ok: boolean; message: string }>;
  /** Saves the token with the other secrets, so it needs the passphrase. */
  connectDatabase(cfg: { url: string; token: string }, passphrase: string): Promise<Secrets>;
  disconnectDatabase(passphrase: string, opts: { deleteRemote: boolean }): Promise<Secrets>;
  /** Call after the passphrase changes, so other devices can still unlock. */
  passphraseChanged(passphrase: string): Promise<void>;

  /** Safe to call often; runs that overlap are joined. */
  syncNow(): Promise<void>;
  /** Fires when a sync brought in chats or reports from elsewhere. */
  onIncoming(cb: () => void): () => void;
  close(): void;
}
