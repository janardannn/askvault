// @vitest-environment jsdom
/** A passkey opens the same lock as the passphrase, and nothing else can. */

import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ITEM_KINDS, type ItemKind } from "@/lib/api";
import { makeLock, WrongPassphrase } from "@/lib/lock";
import { dropKept, keepPasskeyHere, keptKey, passkeyHere } from "@/lib/lock-store";
import { LockedItems } from "@/lib/locked-items";
import { CantHoldKey, canUsePasskeys, deviceHere, NotDone, wayHere } from "@/lib/passkey";
import { Safe } from "@/lib/safe";
import { fakePasskeys } from "./fake-passkeys";
import { FakeRemote } from "./fake-remote";

const WORDS = "a fine passphrase";
let remote: FakeRemote;
const items = () => new LockedItems(remote, "lock");
async function safeOf(person = "ada") {
  const safe = new Safe(remote, person, 100_000);
  await safe.look();
  return safe;
}
const SECRET = new Uint8Array([1, 2, 3]);
async function lockSomething(safe: Safe) {
  const iv = new Uint8Array(12);
  const { key } = safe.state as { key: CryptoKey };
  return { iv, locked: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, SECRET) };
}
async function opens(safe: Safe, { iv, locked }: Awaited<ReturnType<typeof lockSomething>>) {
  const { key } = safe.state as { key: CryptoKey };
  return [...new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, locked))].join() === SECRET.join();
}

beforeEach(async () => {
  remote = new FakeRemote();
  await items().save("key", JSON.stringify((await makeLock(WORDS, 100_000)).saved));
  await dropKept();
  await keepPasskeyHere(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "credentials");
});

test.each([["at once", true], ["only when it is asked again", false]])("a passkey that tells its secret %s opens what the passphrase locked", async (_, secretWhenMade) => {
  const device = fakePasskeys({ secretWhenMade });
  const safe = await safeOf();
  await safe.addPasskey(WORDS);
  expect(safe.state.is).toBe("closed"); // setting it up opens nothing
  expect(safe.passkeys).toMatchObject([{ id: device.made[0].id, transports: ["internal"] }]);
  await safe.open(WORDS, 0);
  const something = await lockSomething(safe);
  const later = await safeOf();
  expect(later.here).toBe(device.made[0].id);
  await later.openWithPasskey(0);
  expect(await opens(later, something)).toBe(true);
});

test("what is saved about it holds neither the passphrase nor the secret of the passkey", async () => {
  const device = fakePasskeys();
  await (await safeOf()).addPasskey(WORDS);
  const text = (await items().get("passkeys"))!;
  expect(text).not.toContain(WORDS);
  expect(text).not.toContain(btoa(String.fromCharCode(...device.made[0].own)));
  expect(Object.keys(JSON.parse(text).list[0]).sort()).toEqual(["at", "id", "iv", "key", "lock", "name", "transports"]);
});

test("a wrong passphrase sets nothing up, and doesn't even ask for the finger", async () => {
  const device = fakePasskeys();
  const safe = await safeOf();
  await expect(safe.addPasskey("a wrong passphrase")).rejects.toThrow(WrongPassphrase);
  expect(device.made).toEqual([]);
  expect(await items().get("passkeys")).toBeNull();
});

test("a passkey that can't give a secret back is refused, and taken back", async () => {
  const device = fakePasskeys({ holdsKeys: false });
  const safe = await safeOf();
  await expect(safe.addPasskey(WORDS)).rejects.toThrow(CantHoldKey);
  expect(device.forgotten).toEqual([device.made[0].id]);
  expect(safe.passkeys).toEqual([]);
});

test("closing the question changes nothing", async () => {
  const device = fakePasskeys();
  const safe = await safeOf();
  await safe.addPasskey(WORDS);
  device.refuses = true;
  await expect(safe.openWithPasskey(0)).rejects.toThrow(NotDone);
  expect(safe.state.is).toBe("closed");
});

test("the time that was chosen counts for a fingerprint too", async () => {
  fakePasskeys();
  const safe = await safeOf();
  await safe.addPasskey(WORDS);
  await safe.openWithPasskey(30);
  expect((await safeOf()).state.is).toBe("open");
  const salt = JSON.parse((await items().get("key"))!).salt;
  expect(await keptKey("ada", salt, Date.now() + 31 * 60_000)).toBeNull();
});

test("setting it up twice on one device keeps one, that works", async () => {
  const device = fakePasskeys();
  const safe = await safeOf();
  await safe.addPasskey(WORDS);
  await safe.addPasskey(WORDS);
  expect(device.made).toHaveLength(1);
  expect(safe.passkeys).toHaveLength(1);
  await safe.openWithPasskey(0);
  expect(safe.state.is).toBe("open");
});

test("two devices can each have one, also when both add theirs at the same time", async () => {
  fakePasskeys();
  const one = await safeOf();
  await one.addPasskey(WORDS);
  const other = fakePasskeys();
  const two = await safeOf();
  await keepPasskeyHere(null);
  await two.addPasskey(WORDS);
  expect((await safeOf()).passkeys).toHaveLength(2);
  expect(two.here).toBe(other.made[0].id);
});

test("another passphrase leaves the passkeys as they are", async () => {
  fakePasskeys();
  const safe = await safeOf();
  await safe.addPasskey(WORDS);
  await safe.change(WORDS, "another fine passphrase");
  const later = await safeOf();
  await later.openWithPasskey(0);
  expect(later.state.is).toBe("open");
});

test("a passphrase that was forgotten can be changed with a fingerprint, and what was locked still opens", async () => {
  const device = fakePasskeys();
  const safe = await safeOf();
  await safe.addPasskey(WORDS);
  await safe.openWithPasskey(0);
  const something = await lockSomething(safe);
  device.refuses = true;
  await expect(safe.change(null, "another fine passphrase")).rejects.toThrow(NotDone);
  await expect(safe.change(null, "short")).rejects.toThrow();
  await (await safeOf()).open(WORDS, 0); // nothing has changed yet
  device.refuses = false;
  await safe.change(null, "another fine passphrase");
  const later = await safeOf();
  await expect(later.open(WORDS, 0)).rejects.toThrow(WrongPassphrase);
  await later.open("another fine passphrase", 0);
  expect(await opens(later, something)).toBe(true);
  await later.close();
  await later.openWithPasskey(0);
  expect(await opens(later, something)).toBe(true);
});

test("without a passkey nothing can be changed by leaving the passphrase out", async () => {
  fakePasskeys();
  const safe = await safeOf();
  await safe.open(WORDS, 0);
  await expect(safe.change(null, "another fine passphrase")).rejects.toThrow();
  await (await safeOf()).open(WORDS, 0);
});

test("a removed passkey opens nothing any more, also in a tab that was open already", async () => {
  const device = fakePasskeys();
  const safe = await safeOf();
  await safe.addPasskey(WORDS);
  const other = await safeOf();
  await safe.removePasskey(device.made[0].id);
  expect(safe.passkeys).toEqual([]);
  expect(await passkeyHere()).toBeNull();
  expect(device.forgotten).toEqual([device.made[0].id]);
  await expect(other.openWithPasskey(0)).rejects.toThrow("removed on another device");
  expect(other.state.is).toBe("closed");
});

test("starting over deletes all chats and what belongs to them, but no settings", async () => {
  const save = (kind: ItemKind, data: unknown) => remote.save({ kind, id: "a", base: 0, token: "t", data });
  for (const kind of ["chat", "report", "progress", "picture"] as const) await save(kind, "locked");
  await remote.save({ kind: "chat", id: "from-before", base: 0, token: "t", data: { title: "Not locked yet" } });
  await save("setting", { ready: true });
  await save("vault", { name: "Fjord notes" });
  await (await safeOf()).startOver();
  const left = (await remote.versions([...ITEM_KINDS])).versions.filter((v) => !v.gone);
  expect(left.map((v) => v.kind).sort()).toEqual(["setting", "vault"]);
  expect(remote.text).not.toContain("Not locked yet");
});

test("when starting over stops halfway, the lock is still there and it can be done again", async () => {
  await remote.save({ kind: "chat", id: "a", base: 0, token: "t", data: "locked" });
  await items().save("all", "x");
  const safe = await safeOf();
  remote.before = (s) => {
    if (s.kind === "chat") throw new Error("No network.");
  };
  await expect(safe.startOver()).rejects.toThrow("No network.");
  expect(await items().get("key")).not.toBeNull();
  remote.before = null;
  await safe.startOver();
  expect(safe.state.is).toBe("none");
  expect((await remote.versions(["chat"])).versions.every((v) => v.gone)).toBe(true);
});

test("a tab that is open notices another lock, also when the passphrase was looked up in between", async () => {
  const safe = await safeOf();
  await safe.open(WORDS, 0);
  const first = safe.state;
  const other = await safeOf();
  await other.startOver();
  await other.create("another fine passphrase", 0);
  await safe.prove("another fine passphrase"); // reads the new one
  expect(safe.state).toMatchObject({ is: "open", lock: (other.state as { lock: string }).lock });
  expect(safe.state).not.toBe(first);
  expect(await safe.isCurrent()).toBe(true);
});

test("starting over takes the passkeys with it", async () => {
  fakePasskeys();
  const safe = await safeOf();
  await safe.addPasskey(WORDS);
  await safe.startOver();
  expect(safe.passkeys).toEqual([]);
  expect(await items().get("passkeys")).toBeNull();
  await safe.create("another fine passphrase", 0);
  expect((await safeOf()).passkeys).toEqual([]);
});

test("damaged or strange passkeys are left out, and the passphrase still works", async () => {
  for (const text of ["{ half", "[]", '{"v":1,"list":[{"id":5}]}', '{"v":1}']) {
    remote = new FakeRemote();
    await items().save("key", JSON.stringify((await makeLock(WORDS, 100_000)).saved));
    await items().save("passkeys", text);
    const safe = await safeOf();
    expect(safe.passkeys).toEqual([]);
    await safe.open(WORDS, 0);
    expect(safe.state.is).toBe("open");
  }
});

test("proving who is there works while it is open, and leaves it as it is", async () => {
  fakePasskeys();
  const safe = await safeOf();
  await safe.addPasskey(WORDS);
  await safe.open(WORDS, 0);
  const { state } = safe;
  await expect(safe.prove("a wrong passphrase")).rejects.toThrow(WrongPassphrase);
  await safe.prove(WORDS);
  await safe.proveWithPasskey();
  expect(safe.state).toBe(state);
});

test("it is only offered where it can work", async () => {
  expect(await canUsePasskeys()).toBe(false); // jsdom knows nothing of it
  fakePasskeys();
  expect(await canUsePasskeys()).toBe(true);
  fakePasskeys({ can: false });
  expect(await canUsePasskeys()).toBe(false);
  fakePasskeys({ holdsKeys: false });
  expect(await canUsePasskeys()).toBe(false);
});

test("it is called what the device calls it", () => {
  expect(wayHere("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("Touch ID");
  expect(wayHere("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)")).toBe("Face ID or Touch ID");
  expect(wayHere("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("Windows Hello");
  expect(deviceHere("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("Mac");
});
