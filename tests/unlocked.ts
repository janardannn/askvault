/** For tests of the whole page: a passphrase that was given in this browser already, or the lock screen would be in the way. */
import { makeLock } from "@/lib/lock";
import { keepOpen } from "@/lib/lock-store";
import { LockedItems } from "@/lib/locked-items";
import { serverInUse } from "./fake-server";

export const PASSPHRASE = "a fine passphrase";
let made: ReturnType<typeof makeLock> | null = null; // it takes a moment, so once is enough

export async function unlocked(person = "ada@example.test") {
  const server = serverInUse();
  const { saved, key } = await (made ??= makeLock(PASSPHRASE, 100_000));
  if (!server.ids("lock").includes("key")) await new LockedItems(server.remote, "lock").save("key", JSON.stringify(saved));
  await keepOpen(key, person, saved.salt, 60);
  server.requests = [];
  server.saves = [];
}
