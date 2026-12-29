/** One person can't take the memory that everyone on the same server shares. */
import { gzipSync } from "node:zlib";
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest";
import { GET, PUT } from "@/app/api/items/route";
import { setServer, type Server } from "@/lib/server/request";
import type { Row, Store } from "@/lib/server/store";
import { ask, databaseAt, fakeServer, tempFolder } from "./server-fakes";

const folder = tempFolder();
afterAll(folder.remove);
afterEach(() => setServer(null));

/** Saves that are waiting for the database, by the id of what is saved. */
let waiting: { id: string; go: () => void }[] = [];
let own: Server;
const row = (id: string): Row => ({ kind: "chat", id, version: 1, at: 1, gone: false, body: Buffer.from("{}") });

beforeEach(async () => {
  waiting = [];
  const fake = fakeServer(folder.path, { A: {}, B: {} });
  for (const who of ["A", "B"]) await fake.accounts.setDatabase(who, { address: databaseAt(who), kind: "sqlite", host: who, certified: true });
  const store: Partial<Store> = {
    save: ({ id }) => new Promise((resolve) => waiting.push({ id, go: () => resolve({ ok: true, version: 1, at: 1 }) })),
    versions: async () => [1, 2, 3].map((n) => row(String(n))),
    async *each() {
      for (const n of [1, 2, 3]) yield row(String(n));
    },
  };
  setServer((own = { ...fake, storeOf: async () => store as Store }));
});

const save = (who: string, id: string) => PUT(ask(who, "PUT", "/api/items", { json: { kind: "chat", id, base: 0, data: {}, token: "made-up-token" } }));
const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

test("a person's requests go on eight at a time, the others wait, and nobody else waits with them", async () => {
  const mine = Array.from({ length: 20 }, (_, n) => save("A", `a${n}`));
  await vi.waitFor(() => expect(waiting).toHaveLength(8));
  const other = save("B", "b");
  await vi.waitFor(() => expect(waiting.map((w) => w.id)).toContain("b"));
  await settled();
  expect(waiting).toHaveLength(9);
  waiting.shift()!.go();
  await vi.waitFor(() => expect(waiting).toHaveLength(9)); // the next one came in
  for (let done = 0; done < 20; ) {
    await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(0));
    for (const { go } of waiting.splice(0)) go(), done++;
  }
  expect((await Promise.all([...mine, other])).map((r) => r.status)).toEqual(Array(21).fill(200));
});

test("an answer that comes bit by bit keeps its turn until it is read, or nobody wants the rest", async () => {
  const list = () => GET(ask("A", "GET", "/api/items?kinds=chat"));
  const open = await Promise.all(Array.from({ length: 8 }, list));
  let ninth = "waits";
  const next = list().then((r) => ((ninth = "came"), r.text()));
  await settled();
  expect(ninth).toBe("waits");
  await open[0].text();
  await next;
  expect(ninth).toBe("came");
  for (const response of open.slice(1)) await response.body!.cancel();
  expect((await Promise.all(Array.from({ length: 8 }, () => list().then((r) => r.text())))).every((text) => text.includes('"id":"3"'))).toBe(true);
});

test("what fails ends its turn as well", async () => {
  for (let i = 0; i < 20; i++) expect((await PUT(ask("A", "PUT", "/api/items", { body: "{" }))).status).toBe(400);
  setServer({ ...own, storeOf: () => Promise.reject(new Error("made up")) });
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  for (let i = 0; i < 20; i++) expect((await save("A", "x")).status).toBe(500);
  quiet.mockRestore();
});

test("a few bytes that become very many are refused", async () => {
  const packed = (megabytes: number) => gzipSync(JSON.stringify({ kind: "chat", id: "x", base: 0, token: "made-up-token", data: "x".repeat(megabytes * 1_000_000) }));
  const send = (megabytes: number) => PUT(ask("A", "PUT", "/api/items", { body: packed(megabytes), headers: { "x-askvault-packed": "gzip" } }));
  expect((await send(30)).status).toBe(413);
  const fits = send(20);
  await vi.waitFor(() => expect(waiting).toHaveLength(1));
  waiting[0].go();
  expect((await fits).status).toBe(200);
});
