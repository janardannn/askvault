/** The engine and the embeddings saved on the server: nothing may be paid for twice, or lost. */

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { EngineCore } from "@/lib/engine/core";
import type { EngineConfig, IndexStatus } from "@/lib/engine/protocol";
import type { Vectors } from "@/lib/engine/pack";
import { Saver } from "@/lib/engine/saver";
import { remoteShelf } from "@/lib/engine/shelf";
import { memoryDb, OFF, ON, sentTexts, stubEmbeddings } from "./engine-fakes";
import { FakeFolder } from "./fake-vault";
import { memoryShelf, problem, stubVectors, vectors } from "./fake-vectors";

const NOTES = {
  "Car.md": "# Repairs\nThe vehicle needs new brakes at the garage.",
  "Health.md": "# Appointment\nPhysician at nine, bring the form.",
  "Food.md": "# Dinner\nAn onion soup from the kitchen shelf.",
};
const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${i}.md`, `Note ${i} about the car`]));
const down = () => problem(503, "database", "Your database can't be reached.");

let calls: ReturnType<typeof stubEmbeddings>;
let server: ReturnType<typeof stubVectors>;
beforeEach(() => {
  calls = stubEmbeddings();
  server = stubVectors();
});
afterEach(() => void vi.useRealTimers());

function visit(files: Record<string, string> | FakeFolder = NOTES, shelf = remoteShelf("", "v1")) {
  const vault = files instanceof FakeFolder ? files : new FakeFolder(files);
  const seen: IndexStatus[] = [];
  const engine = new EngineCore({ db: memoryDb(), root: vault.handle, shelf, onStatus: (s) => seen.push(s), wait: async () => {} });
  const run = async (config: EngineConfig = ON) => {
    await engine.configure(config);
    await engine.sync();
    await engine.settled();
    return engine.status();
  };
  return { engine, vault, seen, run };
}

test("what one visit paid for, the next one loads, on any computer", async () => {
  const first = visit();
  expect(await first.run()).toMatchObject({ state: "idle", embedded: 3 });
  expect(sentTexts(calls)).toHaveLength(3);
  expect(server.count("PUT")).toBe(1);
  calls.length = 0;
  const next = visit();
  expect(await next.run()).toMatchObject({ state: "idle", embedded: 3 });
  expect(sentTexts(calls)).toEqual([]);
  expect((await next.engine.search("automobile"))[0]).toMatchObject({ path: "Car.md", via: ["meaning"] });
  // the text of the notes is nowhere in what was saved
  const saved = Buffer.concat([...server.of("fake/embed").values()]).toString("latin1");
  for (const word of ["vehicle", "Physician", "onion", "Car", ".md"]) expect(saved).not.toContain(word);
});

test("nothing is paid for before everything saved is there, whichever is slower", async () => {
  await visit().run();
  calls.length = 0;
  let go = () => {};
  server.instead = async (method) => (method === "GET" && (await new Promise<void>((r) => (go = r))), null);
  const { engine, run } = visit({ ...NOTES, "New.md": "A new holiday flight" });
  const running = run();
  await vi.waitFor(async () => expect((await engine.status()).notes).toBe(4));
  await new Promise((r) => setTimeout(r, 20));
  expect(calls).toEqual([]);
  expect((await engine.status()).state).toBe("embedding");
  go();
  expect(await running).toMatchObject({ state: "idle", embedded: 4 });
  expect(sentTexts(calls)).toEqual(["New\n\nA new holiday flight"]);
});

test("when loading fails, nothing is made, the status says why, and the next update tries again", async () => {
  await visit().run();
  calls.length = 0;
  for (const break_ of [() => (server.instead = down), () => (server.cut = { after: 20, how: "error" })]) {
    server.instead = null;
    server.cut = null;
    break_();
    const { engine, run } = visit();
    const status = await run();
    expect(status).toMatchObject({ state: "error", notes: 3 });
    expect(status.message).toMatch(/couldn't be loaded, so nothing new was sent.*(database can't be reached|didn't load completely).*Search by words still works/);
    expect((await engine.search("onion"))[0].path).toBe("Food.md");
    server.instead = null;
    server.cut = null;
    await engine.sync();
    await engine.settled();
    expect(await engine.status()).toMatchObject({ state: "idle", embedded: 3 });
  }
  expect(calls).toEqual([]);
});

test("a load that hangs doesn't hold up turning it off", async () => {
  server.instead = () => new Promise(() => {});
  const { engine } = visit();
  await engine.configure(ON);
  await engine.sync();
  await engine.configure(OFF);
  expect(await engine.status()).toMatchObject({ state: "idle", notes: 3 });
});

test("the estimate knows what is saved, and says nothing when that can't be loaded", async () => {
  await visit().run();
  const { engine, run } = visit({ ...NOTES, "New.md": "A new holiday flight" });
  await run(OFF);
  expect(await engine.estimateEmbedding("fake/embed")).toMatchObject({ sections: 1, ready: true });
  expect(await engine.estimateEmbedding("other/embed")).toMatchObject({ sections: 4 });
  const asked = server.count("GET");
  await engine.estimateEmbedding("fake/embed");
  expect(server.count("GET")).toBe(asked);
  const broken = visit();
  await broken.run(OFF);
  server.instead = down;
  await expect(broken.engine.estimateEmbedding("fake/embed")).rejects.toThrow(/couldn't be loaded/);
  server.instead = null;
  expect(await broken.engine.estimateEmbedding("fake/embed")).toMatchObject({ sections: 0 });
});

test("what can't be saved stays usable, and is saved later", async () => {
  server.instead = (method) => (method === "PUT" ? down() : null);
  const { engine, run } = visit();
  expect(await run()).toMatchObject({ state: "idle", embedded: 3 });
  expect((await engine.search("automobile"))[0].path).toBe("Car.md");
  expect(server.of("fake/embed").size).toBe(0);
  server.instead = null;
  await vi.waitFor(() => expect(server.of("fake/embed").size).toBe(1), 3000);
  calls.length = 0;
  expect(await visit().run()).toMatchObject({ embedded: 3 });
  expect(calls).toEqual([]);
});

test("when too much waits to be saved, no more is paid for until saving works again", async () => {
  server.instead = (method) => (method === "PUT" ? down() : null);
  const { engine, run } = visit(many(3000));
  const stuck = await run();
  expect(stuck).toMatchObject({ state: "error", message: expect.stringMatching(/can't be saved, so no more is made.*database can't be reached/) });
  expect(sentTexts(calls).length).toBeGreaterThanOrEqual(1000);
  expect(sentTexts(calls).length).toBeLessThan(1300);
  server.instead = null;
  await vi.waitFor(async () => expect(await engine.status()).toMatchObject({ state: "idle", embedded: 3000 }), 8000);
  expect(sentTexts(calls)).toHaveLength(3000);
});

test("closing saves what is left, and doesn't wait forever", async () => {
  let refuse = true;
  server.instead = (method) => (method === "PUT" && refuse ? down() : null);
  const { engine, run } = visit();
  await run();
  refuse = false;
  await engine.close();
  expect(server.of("fake/embed").size).toBe(1);

  const hanging = new Saver(() => new Promise(() => {}));
  hanging.add(vectors(0, 3));
  const started = performance.now();
  await hanging.close(100);
  expect(performance.now() - started).toBeLessThan(1000);
  const refusing = new Saver(async () => { throw new Error("no"); });
  refusing.add(vectors(0, 3));
  await refusing.close(100);
});

test("packs are saved as soon as 500 wait, and ten seconds after the first at the latest", async () => {
  vi.useFakeTimers();
  const packs: number[] = [];
  const saver = new Saver(async (v: Vectors) => void packs.push(v.length));
  saver.add(vectors(0, 64));
  await vi.advanceTimersByTimeAsync(6000);
  saver.add(vectors(64, 128));
  await vi.advanceTimersByTimeAsync(3900);
  expect(packs).toEqual([]);
  await vi.advanceTimersByTimeAsync(200);
  expect(packs).toEqual([128]);
  for (let i = 0; i < 8; i++) saver.add(vectors(i * 64, i * 64 + 64));
  await vi.advanceTimersByTimeAsync(0);
  expect(packs).toEqual([128, 512]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(packs).toEqual([128, 512]);
});

test("a save that fails is tried again less and less often, with everything that came since", async () => {
  vi.useFakeTimers();
  const packs: number[] = [];
  const tries: number[] = [];
  let works = false;
  const recovered = vi.fn();
  const saver = new Saver(async (v: Vectors) => {
    tries.push(Date.now());
    if (!works) throw new Error("no");
    packs.push(v.length);
  }, recovered);
  saver.add(vectors(0, 10));
  await vi.advanceTimersByTimeAsync(10_000);
  saver.add(vectors(10, 20));
  await vi.advanceTimersByTimeAsync(200_000);
  const gaps = tries.slice(1).map((t, i) => t - tries[i]);
  expect(gaps).toEqual([1000, 2000, 5000, 10_000, 30_000, 60_000, 60_000]);
  works = true;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(packs).toEqual([20]);
  expect(recovered).toHaveBeenCalledTimes(1);
});

test("one save at a time, and what comes meanwhile goes with the next", async () => {
  const packs: number[] = [];
  let finish = () => {};
  const saver = new Saver(async (v: Vectors) => {
    packs.push(v.length);
    await new Promise<void>((r) => (finish = r));
  });
  saver.add(vectors(0, 500));
  saver.add(vectors(500, 600));
  const flushed = Promise.all([saver.flush(), saver.flush()]);
  await Promise.resolve();
  expect(packs).toEqual([500]);
  finish();
  await vi.waitFor(() => expect(packs).toEqual([500, 100]));
  finish();
  expect(await flushed).toEqual([true, true]);
});

test("askvault's own server saying no is passed on in its words, not blamed on OpenRouter", async () => {
  calls = stubEmbeddings(() => problem(401, "signed-out", "You are signed out. Sign in again."));
  server = stubVectors();
  expect(await visit().run()).toMatchObject({ state: "error", problem: "other", message: expect.stringMatching(/^You are signed out\. Sign in again\. .*Search by words still works\.$/) });
  expect(calls).toHaveLength(1);
});

test("old embeddings are tidied once, when it is certain what is still used", async () => {
  const { shelf } = memoryShelf();
  const tidy = vi.spyOn(shelf, "tidy");
  const { engine, vault, run } = visit(NOTES, shelf);
  const getFile = vault.handle.getFileHandle;
  expect(getFile).toBeDefined();
  await run();
  await engine.sync();
  await engine.settled();
  expect(tidy).toHaveBeenCalledTimes(1);
  expect(tidy.mock.calls[0][1].size).toBe(3);

  tidy.mockClear();
  const empty = visit({}, shelf);
  await empty.run();
  const lost = visit(NOTES, shelf);
  lost.vault.revoked = true;
  await lost.run();
  expect(tidy).not.toHaveBeenCalled();
});
