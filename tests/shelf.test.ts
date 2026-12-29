/** Saved embeddings: they cost money, so none may be lost, made twice or read wrongly. */

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LARGEST_PACK, SAFE_ID } from "@/lib/api";
import { fromPack, toPacks, type Vectors } from "@/lib/engine/pack";
import { remoteShelf, type Shelf } from "@/lib/engine/shelf";
import { problem, stubVectors, vectors } from "./fake-vectors";

let server: ReturnType<typeof stubVectors>;
beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("nothing else may use the network here");
  });
  server = stubVectors();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function all(shelf: Shelf, model = "m/one"): Promise<Vectors> {
  const found: Vectors = [];
  for await (const some of shelf.load(model)) found.push(...some);
  return found;
}
const VAULT = "3f2a91bc-0000-4000-8000-000000000000";

test("what is saved comes back the same, however the answer is cut into pieces", async () => {
  const shelf = remoteShelf("", VAULT);
  await shelf.save("m/one", vectors(0, 500));
  await shelf.save("m/one", vectors(500, 520));
  await shelf.save("m/two", vectors(0, 3, 4));
  for (const chunk of [1, 7, 4096, 1e6]) {
    server.chunk = chunk;
    expect(await all(shelf)).toEqual(vectors(0, 520));
  }
  expect(await all(shelf, "m/two")).toEqual(vectors(0, 3, 4));
  expect(await all(shelf, "m/none")).toEqual([]);
  for (const id of server.of("m/one").keys()) expect(id).toMatch(SAFE_ID);
});

test("ten thousand sections of 1,536 numbers fit in packs the server takes, and load quickly", async () => {
  const shelf = remoteShelf();
  const one = vectors(0, 10_000, 1536);
  await shelf.save("m/one", one);
  const sizes = [...server.of("m/one").values()].map((p) => p.length);
  expect(sizes.length).toBeGreaterThan(1);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(LARGEST_PACK);
  expect(sizes.reduce((a, b) => a + b)).toBeLessThan(16_000_000);
  server.chunk = 65_536;
  const before = performance.now();
  expect(await all(shelf)).toHaveLength(10_000);
  expect(performance.now() - before).toBeLessThan(3000);
});

test("embeddings of different lengths never share a pack", () => {
  const packs = toPacks([...vectors(0, 3, 4), ...vectors(3, 5, 6)]);
  expect(packs.map((p) => fromPack(p)!.vectors.length)).toEqual([3, 2]);
  expect(toPacks([])).toEqual([]);
});

test("when a model makes embeddings of another length, the newer ones win, in whatever order they come", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: 1_800_000_000_000 });
  const shelf = remoteShelf("", VAULT);
  await shelf.save("m/one", vectors(0, 5, 4));
  vi.setSystemTime(1_800_000_100_000);
  await shelf.save("m/one", vectors(0, 5, 6));
  const last = async () => {
    let kept: Vectors = [];
    for await (const some of shelf.load("m/one")) kept = some;
    return kept;
  };
  expect(await last()).toEqual(vectors(0, 5, 6));
  const packs = [...server.of("m/one")].reverse();
  server.packs.set("m/one", new Map(packs));
  expect(await last()).toEqual(vectors(0, 5, 6));
});

test.each(["error", "end"] as const)("an answer that breaks off (%s) is a failure, not all there is", async (how) => {
  const shelf = remoteShelf();
  await shelf.save("m/one", vectors(0, 100));
  server.cut = { after: 700, how };
  await expect(all(shelf)).rejects.toMatchObject({ name: "ServerProblem", code: "offline" });
  server.cut = { after: 2, how };
  await expect(all(shelf)).rejects.toMatchObject({ code: "offline" });
});

test("a server that goes silent is given up on", async () => {
  vi.useFakeTimers();
  server.instead = () => new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array([0, 0])) }));
  const waiting = expect(all(remoteShelf())).rejects.toMatchObject({ code: "offline" });
  await vi.advanceTimersByTimeAsync(61_000);
  await waiting;
});

test("the server's own words come through when it refuses", async () => {
  server.instead = () => problem(401, "signed-out", "You are signed out.");
  await expect(all(remoteShelf())).rejects.toMatchObject({ code: "signed-out", message: "You are signed out." });
  await expect(remoteShelf().save("m/one", vectors(0, 1))).rejects.toMatchObject({ code: "signed-out" });
});

test("a damaged pack is skipped, reported once and never deleted", async () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  const shelf = remoteShelf("", VAULT);
  await shelf.save("m/one", vectors(0, 10));
  await shelf.save("m/one", vectors(10, 20));
  await shelf.save("m/one", vectors(20, 30));
  const [first, second] = [...server.of("m/one").keys()];
  server.of("m/one").get(first)![40] ^= 1;
  server.of("m/one").set(second, server.of("m/one").get(second)!.slice(0, 50));
  server.of("m/one").set("strange", new Uint8Array([1, 2, 3]));
  server.of("m/one").set("empty", new Uint8Array());
  expect(await all(shelf)).toEqual(vectors(20, 30));
  expect(await all(remoteShelf("", VAULT))).toEqual(vectors(20, 30));
  expect(said).toHaveBeenCalledTimes(4);
  expect(server.count("DELETE")).toBe(0);
  expect(server.of("m/one").size).toBe(5);
});

test("a pack that is sent again because its answer got lost isn't there twice", async () => {
  const shelf = remoteShelf("", VAULT);
  let lost = true;
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const answer = await rest(url, init);
    if (lost) throw new TypeError("Failed to fetch");
    return answer;
  });
  await expect(shelf.save("m/one", vectors(0, 10))).rejects.toMatchObject({ code: "offline" });
  lost = false;
  await shelf.save("m/one", vectors(0, 10));
  expect(server.of("m/one").size).toBe(1);
});

const hashes = (from: number, to: number) => new Set(vectors(from, to).map(([h]) => h));

test("tidying keeps what is used, saves it before anything is deleted, and leaves the rest alone when it isn't worth it", async () => {
  await remoteShelf("", "another-vault").save("m/one", vectors(5000, 5010));
  const shelf = remoteShelf("", VAULT);
  for (let i = 0; i < 3000; i += 500) await shelf.save("m/one", vectors(i, i + 500));
  await all(shelf);
  server.calls.length = 0;
  await shelf.tidy("m/one", hashes(0, 1500));
  expect(server.calls).toEqual([]);

  await shelf.tidy("m/one", hashes(100, 600));
  const methods = server.calls.map((c) => c.method);
  expect(methods).toEqual(["GET", "PUT", "DELETE"]);
  const left = await all(shelf);
  expect(new Set(left.map(([h]) => h))).toEqual(new Set([...hashes(100, 600), ...hashes(5000, 5010)]));
  expect(left).toEqual(expect.arrayContaining(vectors(100, 600)));
  server.calls.length = 0;
  await shelf.tidy("m/one", hashes(100, 600));
  expect(server.calls).toEqual([]);
});

test("many small packs become a few", async () => {
  const shelf = remoteShelf("", VAULT);
  for (let i = 0; i < 60; i++) await shelf.save("m/one", vectors(i, i + 1));
  await shelf.tidy("m/one", hashes(0, 60));
  expect(server.of("m/one").size).toBe(1);
  expect((await all(shelf)).sort()).toEqual(vectors(0, 60).sort());
});

test("tidying that can't read or save everything deletes nothing", async () => {
  const shelf = remoteShelf("", VAULT);
  for (let i = 0; i < 3000; i += 500) await shelf.save("m/one", vectors(i, i + 500));
  server.instead = (method) => (method === "PUT" ? problem(503, "database", "Your database can't be reached.") : null);
  await expect(shelf.tidy("m/one", hashes(0, 10))).rejects.toMatchObject({ code: "database" });
  server.instead = null;
  server.cut = { after: 9000, how: "error" };
  await expect(shelf.tidy("m/one", hashes(0, 10))).rejects.toMatchObject({ code: "offline" });
  expect(server.count("DELETE")).toBe(0);
  expect(server.of("m/one").size).toBe(6);
});

test("a model that isn't used anymore loses this vault's packs, and only those", async () => {
  await remoteShelf("", "another-vault").save("m/one", vectors(0, 5));
  await remoteShelf("", VAULT).save("m/one", vectors(5, 10));
  await remoteShelf("", VAULT).save("m/two", vectors(5, 10));
  const shelf = remoteShelf("", VAULT);
  await all(shelf);
  await shelf.tidy("m/one", new Set());
  expect(await all(shelf)).toEqual(vectors(0, 5));
  expect(await all(shelf, "m/two")).toHaveLength(5);
});
