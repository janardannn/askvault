/** Sealing: what goes into a database can be opened only with the right key, and only as what it was. */
import { expect, test } from "vitest";
import { keyFrom, newDataKey, open, seal, Unreadable } from "@/lib/server/crypto";

const key = newDataKey();
const text = (words: string) => new TextEncoder().encode(words);
const master = "a made-up master secret of 40 characters";

test("what was sealed comes back the same, also when it is empty or large", () => {
  for (const plain of [text("Hello, ಕನ್ನಡ"), new Uint8Array(0), new Uint8Array(3_000_000).fill(7)]) {
    expect(Buffer.compare(open(key, "chat/1", seal(key, "chat/1", plain)), Buffer.from(plain))).toBe(0);
  }
});

test("nothing of the text shows, and the same text never looks the same twice", () => {
  const [a, b] = [seal(key, "chat/1", text("tide table")), seal(key, "chat/1", text("tide table"))];
  expect(Buffer.from(a).includes("tide")).toBe(false);
  expect(Buffer.compare(a, b)).not.toBe(0);
  expect(a.length).toBe(1 + 12 + 16 + 10);
});

test("another key, or a claim to be something else, opens nothing", () => {
  const sealed = seal(key, "chat/1", text("tide table"));
  expect(() => open(newDataKey(), "chat/1", sealed)).toThrow(Unreadable);
  expect(() => open(key, "chat/2", sealed)).toThrow(Unreadable);
  expect(() => open(key, "report/1", sealed)).toThrow(Unreadable);
});

test("a byte that was changed, added or cut off is noticed, wherever it is", () => {
  const sealed = seal(key, "chat/1", text("tide table"));
  for (let i = 0; i < sealed.length; i++) {
    const changed = Uint8Array.from(sealed);
    changed[i] ^= 1;
    expect(() => open(key, "chat/1", changed)).toThrow(Unreadable);
    expect(() => open(key, "chat/1", sealed.subarray(0, i))).toThrow(Unreadable);
  }
  expect(() => open(key, "chat/1", new Uint8Array([...sealed, 0]))).toThrow(Unreadable);
});

test("the message of the error says nothing about the contents", () => {
  const sealed = seal(key, "chat/secret-id", text("tide table"));
  try {
    open(newDataKey(), "chat/secret-id", sealed);
    expect.unreachable();
  } catch (err) {
    expect(String(err)).not.toMatch(/tide|secret-id/);
  }
});

test("the master secret gives each purpose a key of its own, and always the same one", () => {
  const keys = (["auth", "wrap", "cookie"] as const).map((purpose) => keyFrom(master, purpose).toString("hex"));
  expect(new Set(keys).size).toBe(3);
  expect(keyFrom(master, "wrap").toString("hex")).toBe(keys[1]);
  expect(keyFrom(`${master}!`, "wrap").toString("hex")).not.toBe(keys[1]);
  expect(keyFrom(master, "wrap")).toHaveLength(32);
});

test("every person gets another data key", () => {
  expect(newDataKey()).toHaveLength(32);
  expect(newDataKey().equals(newDataKey())).toBe(false);
});
