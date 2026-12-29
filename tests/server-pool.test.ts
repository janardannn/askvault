/** Keeping databases open while they are used, with stores that only pretend. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Keeper } from "@/lib/server/accounts";
import { DatabaseTrouble } from "@/lib/server/database-trouble";
import { storePool } from "@/lib/server/pool";
import type { Store } from "@/lib/server/store";
import { Refused } from "@/lib/server/trouble";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const keeper = (userId: string, address = "postgresql://one", key = 1): Keeper => ({
  userId,
  dataKey: Buffer.alloc(32, key),
  key: null,
  database: { address, kind: "postgresql", host: "db.example.com", certified: true },
  activeOn: null,
});

function pretend() {
  const opened: { userId: string; closed: number; versions: ReturnType<typeof vi.fn> }[] = [];
  const open = vi.fn(async ({ userId }: Keeper) => {
    const store = { userId, closed: 0, versions: vi.fn(async () => []) };
    opened.push(store);
    return { ...store, close: async () => void store.closed++ } as unknown as Store;
  });
  return { open, opened };
}

test("what one person does at the same time shares one store, which closes after a minute without use", async () => {
  const { open, opened } = pretend();
  const storeOf = storePool(open);
  const stores = await Promise.all([1, 2, 3].map(() => storeOf(keeper("a"))));
  await Promise.all(stores.map((s) => s.versions(["chat"])));
  await stores[0].close(); // the others go on
  expect(open).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(50_000);
  await (await storeOf(keeper("a"))).versions(["chat"]);
  await vi.advanceTimersByTimeAsync(50_000);
  expect(opened[0].closed).toBe(0);
  await vi.advanceTimersByTimeAsync(11_000);
  expect(opened[0].closed).toBe(1);
  await storeOf(keeper("a"));
  expect(open).toHaveBeenCalledTimes(2);
});

test("a store in use stays open, however long it takes", async () => {
  const { open, opened } = pretend();
  const store = await storePool(open)(keeper("a"));
  let finish = () => {};
  opened[0].versions.mockImplementation(() => new Promise<never[]>((resolve) => (finish = () => resolve([]))));
  const asked = store.versions(["chat"]);
  await vi.advanceTimersByTimeAsync(200_000);
  expect(opened[0].closed).toBe(0);
  finish();
  await asked;
  await vi.advanceTimersByTimeAsync(61_000);
  expect(opened[0].closed).toBe(1);
});

test("two people never share a store, even with the same address", async () => {
  const { open } = pretend();
  const storeOf = storePool(open);
  await storeOf(keeper("a", "postgresql://same", 1));
  await storeOf(keeper("b", "postgresql://same", 1));
  await storeOf(keeper("a", "postgresql://same", 2));
  await storeOf(keeper("a", "postgresql://other", 1));
  expect(open).toHaveBeenCalledTimes(4);
});

test("a server that slept for an hour opens the database again", async () => {
  const { open, opened } = pretend();
  const storeOf = storePool(open);
  await storeOf(keeper("a"));
  vi.setSystemTime(Date.now() + 3_600_000); // the timers didn't run
  await storeOf(keeper("a"));
  expect(open).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(0);
  expect(opened[0].closed).toBe(1);
});

test("after the database went away the next request connects anew, and other problems change nothing", async () => {
  const { open, opened } = pretend();
  const storeOf = storePool(open);
  const store = await storeOf(keeper("a"));
  opened[0].versions.mockRejectedValueOnce(new DatabaseTrouble("full"));
  await expect(store.versions(["chat"])).rejects.toMatchObject({ why: "full" });
  await storeOf(keeper("a"));
  expect(open).toHaveBeenCalledTimes(1);
  opened[0].versions.mockRejectedValueOnce(new DatabaseTrouble("away"));
  await expect(store.versions(["chat"])).rejects.toMatchObject({ why: "away" });
  await storeOf(keeper("a"));
  expect(open).toHaveBeenCalledTimes(2);
});

test("a saved address that leads nowhere now counts as a database that can't be reached", async () => {
  const open = vi.fn().mockRejectedValue(new Refused("There is no such host."));
  const storeOf = storePool(open);
  await expect(storeOf(keeper("a"))).rejects.toMatchObject({ code: "database", why: "away" });
  await expect(storeOf(keeper("a"))).rejects.toMatchObject({ code: "database" });
  expect(open).toHaveBeenCalledTimes(2);
  await expect(storeOf({ ...keeper("a"), database: null })).rejects.toMatchObject({ code: "no-database" });
});

test("a full pool closes the store that was unused the longest", async () => {
  const { open, opened } = pretend();
  const storeOf = storePool(open);
  for (let i = 0; i < 61; i++) {
    await storeOf(keeper(`person ${i}`));
    vi.setSystemTime(Date.now() + 1);
  }
  await vi.advanceTimersByTimeAsync(0);
  expect(opened.map((s) => s.closed)).toEqual([1, ...Array(60).fill(0)]);
});

test("a copy goes from one store to the other, and keeps both open", async () => {
  const { open, opened } = pretend();
  const storeOf = storePool(open);
  const [from, to] = [await storeOf(keeper("a", "postgresql://old")), await storeOf(keeper("a", "postgresql://new"))];
  const inner = (await open.mock.results[0].value) as Store;
  let finish = () => {};
  inner.copyTo = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  const copying = from.copyTo(to, () => {});
  expect(inner.copyTo).toHaveBeenCalledWith(await open.mock.results[1].value, expect.any(Function));
  await vi.advanceTimersByTimeAsync(300_000);
  expect(opened.map((s) => s.closed)).toEqual([0, 0]);
  finish();
  await copying;
  await vi.advanceTimersByTimeAsync(61_000);
  expect(opened.map((s) => s.closed)).toEqual([1, 1]);
});
