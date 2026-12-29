import { expect, test } from "vitest";
import { CantOpen, changePassphrase, isLockedKey, makeLock, openLock, seal, unseal, WrongPassphrase } from "@/lib/lock";

const ROUNDS = 100_000; // the fewest that are accepted, to keep this quick
const PASS = "correct horse battery";

test("the passphrase opens the lock, and nothing else does", async () => {
  const { saved, key } = await makeLock(PASS, ROUNDS);
  const sealed = await seal(key, "chunk/a", { text: "The berth costs 1400." });
  expect(await unseal(await openLock(PASS, saved), "chunk/a", sealed)).toEqual({ text: "The berth costs 1400." });
  await expect(openLock("correct horse batterz", saved)).rejects.toThrow(WrongPassphrase);
  expect(JSON.stringify(saved)).not.toContain("horse");
  expect(isLockedKey(JSON.parse(JSON.stringify(saved)))).toBe(true);
});

test("the open key can be used, but not read", async () => {
  const { saved, key } = await makeLock(PASS, ROUNDS);
  for (const k of [key, await openLock(PASS, saved)]) {
    expect(k.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", k)).rejects.toThrow();
  }
});

test("a new passphrase keeps everything that was locked", async () => {
  const { saved, key } = await makeLock(PASS, ROUNDS);
  const sealed = await seal(key, "memory/graph", [1, 2]);
  const next = await changePassphrase(PASS, "another one entirely", saved, ROUNDS);
  expect(await unseal(await openLock("another one entirely", next), "memory/graph", sealed)).toEqual([1, 2]);
  await expect(openLock(PASS, next)).rejects.toThrow(WrongPassphrase);
  await expect(changePassphrase("wrong", "x", saved, ROUNDS)).rejects.toThrow(WrongPassphrase);
});

test("nothing can be read in another place, with another key, or after a change", async () => {
  const [one, other] = [await makeLock(PASS, ROUNDS), await makeLock(PASS, ROUNDS)];
  const sealed = await seal(one.key, "chunk/a", "secret");
  const changed = `${sealed.slice(0, 30)}${sealed[30] === "A" ? "B" : "A"}${sealed.slice(31)}`;
  await expect(unseal(one.key, "chunk/b", sealed)).rejects.toThrow(CantOpen);
  await expect(unseal(other.key, "chunk/a", sealed)).rejects.toThrow(CantOpen);
  for (const bad of [changed, "", "x", null, 5]) await expect(unseal(one.key, "chunk/a", bad)).rejects.toThrow(CantOpen);
  expect(await seal(one.key, "chunk/a", "secret")).not.toBe(sealed); // never the same twice
});

test("é is é, however it was typed", async () => {
  const { saved } = await makeLock("cafe\u0301 au lait noir", ROUNDS);
  await expect(openLock("caf\u00e9 au lait noir", saved)).resolves.toBeTruthy();
});

test("a lock with a silly number of rounds is refused before any work", async () => {
  const { saved } = await makeLock(PASS, ROUNDS);
  await expect(openLock(PASS, { ...saved, rounds: 1 })).rejects.toThrow(CantOpen);
  await expect(openLock(PASS, { ...saved, rounds: 1e12 })).rejects.toThrow(CantOpen);
});
