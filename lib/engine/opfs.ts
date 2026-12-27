/** The index file in Chrome's private file storage. Works in a worker only. */

import sqlite3InitModule, { type SAHPoolUtil } from "@sqlite.org/sqlite-wasm";
import type { Store } from "./host";
import type { Db } from "./schema";

const FILE = "/index.db";
const PATIENCE = 10_000;

export function opfsStore(vaultId: string): Store {
  let pool: SAHPoolUtil | null = null;
  let db: Db | null = null;

  async function reach(): Promise<SAHPoolUtil> {
    const sqlite3 = await sqlite3InitModule();
    const giveUpAt = Date.now() + PATIENCE;
    for (;;) {
      try {
        pool ??= await sqlite3.installOpfsSAHPoolVfs({
          name: "askvault",
          directory: `askvault-index-${vaultId}`,
          // by default a failed start deletes the files, which here only means another tab still has them
          preserveOnInitFailure: true,
          // missing from the type: allow another try after a failure, and don't log each one
          ...{ forceReinitIfPreviouslyFailed: true, verbosity: 0 },
        });
        return await pool.unpauseVfs();
      } catch (err) {
        // the tab we took over from needs a moment to let go
        if ((err as Error)?.name !== "NoModificationAllowedError" || Date.now() > giveUpAt) throw err;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  }

  return {
    async open() {
      const { OpfsSAHPoolDb } = await reach();
      return (db = new OpfsSAHPoolDb(FILE));
    },
    close() {
      db?.close();
      db = null;
      if (pool && !pool.isPaused()) pool.pauseVfs();
    },
    async erase() {
      await (await reach()).wipeFiles();
    },
  };
}
