import { beforeEach, expect, test, vi } from "vitest";
import { EngineCore } from "@/lib/engine/core";
import { embedBatch } from "@/lib/engine/embed";
import { engineFor, memoryDb, OFF, ON, sentTexts, stubEmbeddings } from "./engine-fakes";
import { FakeFolder } from "./fake-vault";

const NOTES = {
  "Car.md": "# Repairs\nThe vehicle needs new brakes at the garage.",
  "Health.md": "# Appointment\nPhysician at nine, bring the form.",
  "Food.md": "# Dinner\nAn onion soup from the kitchen shelf.",
  "Misc.md": "# Misc\nPaint the fence.",
};
const error = (status: number, message: string) => Response.json({ error: { code: status, message } }, { status });
const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${i}.md`, `Note ${i} about the car`]));

let calls: ReturnType<typeof stubEmbeddings>;
beforeEach(() => {
  calls = stubEmbeddings();
});

test("with search by meaning off, nothing leaves the device", async () => {
  const { engine } = await engineFor(NOTES, OFF);
  await engine.search("automobile");
  await engine.findExact("vehicle");
  await engine.related("Car.md");
  await engine.estimateEmbedding("fake/embed");
  await engine.rebuild();
  await engine.settled();
  expect(calls).toEqual([]);
});

test("turning it off stops at once, queries included", async () => {
  const { engine } = await engineFor(NOTES, ON);
  const before = calls.length;
  expect(before).toBeGreaterThan(0);
  await engine.configure(OFF);
  await engine.sync();
  await engine.settled();
  await engine.search("automobile");
  expect(calls).toHaveLength(before);
  expect((await engine.status()).embedded).toBe(0);
});

test("turning it off, or leaving a folder out, counts for what hasn't been sent yet", async () => {
  const files = { ...many(300), ...Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`Private/${i}.md`, `diary ${i}`])) };
  const { engine } = await engineFor(files, OFF);
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const reply = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (calls.length >= 1) await gate;
    return reply(url, init);
  });
  await engine.configure(ON);
  await vi.waitFor(() => expect(calls.length).toBe(1));
  expect((await engine.status()).state).toBe("embedding");
  await engine.configure({ ...ON, excluded: ["Private"] });
  release();
  await engine.settled();
  expect(sentTexts(calls).slice(64).join()).not.toContain("diary");

  const again = await engineFor(files, OFF);
  calls = stubEmbeddings();
  await again.engine.configure(ON);
  await again.engine.configure(OFF);
  await again.engine.settled();
  await new Promise((r) => setTimeout(r, 10));
  expect(calls.length).toBeLessThanOrEqual(1);
  expect(await again.engine.status()).toMatchObject({ state: "idle", embedded: 0 });
});

test("finds notes that share no words with the question", async () => {
  const { engine } = await engineFor(NOTES, ON);
  expect(await engine.status()).toMatchObject({ state: "idle", sections: 4, embedded: 4 });
  const [top] = await engine.search("automobile");
  expect(top).toMatchObject({ path: "Car.md", via: ["meaning"] });
  expect((await engine.search("soup"))[0]).toMatchObject({ path: "Food.md", via: ["keyword", "meaning"] });
  expect(await engine.search("automobile", { mode: "keyword" })).toEqual([]);
});

test("filters apply to meaning too", async () => {
  const { engine } = await engineFor({ ...many(30), "Old/x.md": "The vehicle is parked" }, ON);
  const hits = await engine.search("automobile", { filters: { folder: "Old" } });
  expect(hits.map((h) => h.path)).toEqual(["Old/x.md"]);
});

test("each request goes through askvault's own server without a key, refuses training by default, and carries heading and text", async () => {
  await engineFor({ "Secret name.md": "# Trip\n\n## Packing\nsocks" }, ON);
  expect(calls[0].url).toBe("/api/openrouter/embeddings");
  expect(new Headers(calls[0].headers).has("authorization")).toBe(false);
  expect(calls[0].body).toMatchObject({ model: "fake/embed", provider: { only: ["fake"], data_collection: "deny" } });
  expect(sentTexts(calls)).toEqual(["Trip > Packing\n\n# Trip\n\n## Packing\nsocks"]);
  calls.length = 0;
  await engineFor(NOTES, { excluded: [], embedding: { ...ON.embedding!, allowTraining: true } });
  expect(calls[0].body.provider.data_collection).toBe("allow");
});

test("nothing is paid for twice: moves, renames, copies, rebuilds and restarts", async () => {
  const db = memoryDb();
  const { engine, vault } = await engineFor({ ...NOTES, "Copy of Car.md": NOTES["Car.md"] }, ON, db);
  expect(sentTexts(calls)).toHaveLength(4);
  calls.length = 0;

  vault.files.set("Garage/New name.md", vault.files.get("Car.md")!);
  vault.files.delete("Car.md");
  await engine.sync();
  await engine.rebuild();
  await engine.settled();
  const restarted = await engineFor(vault, ON, db);
  expect(sentTexts(calls)).toEqual([]);
  expect((await restarted.engine.search("automobile", {})).map((h) => h.path)).toContain("Garage/New name.md");

  calls.length = 0;
  vault.write("Food.md", "# Dinner\nA new recipe.");
  await engine.sync();
  await engine.settled();
  expect(sentTexts(calls)).toEqual(["Dinner\n\n# Dinner\nA new recipe."]);
});

test("notes left out are never sent", async () => {
  await engineFor({ ...NOTES, "Private/x.md": "my diary" }, { ...ON, excluded: ["Private"] });
  expect(sentTexts(calls).join()).not.toContain("diary");
});

test("pasted images and other encoded data are never sent", async () => {
  const image = "iVBORw0KGgo".repeat(3000);
  const { engine } = await engineFor({ "a.md": `# Holiday\nOn the boat ![](data:image/png;base64,${image}) all day` }, ON);
  expect(sentTexts(calls).join("")).toContain("On the boat");
  expect(sentTexts(calls).join("").length).toBeLessThan(500);
  const { sections, embedded } = await engine.status();
  expect(embedded).toBe(sections);
});

test("the estimate counts only what hasn't been sent", async () => {
  const { engine, vault } = await engineFor({ ...NOTES, "Copy.md": NOTES["Car.md"], "Empty.md": "" }, OFF);
  const all = await engine.estimateEmbedding("fake/embed");
  expect(all).toMatchObject({ sections: 4, ready: true });
  expect(all.tokens).toBeGreaterThan(30);
  await engine.configure(ON);
  await engine.settled();
  expect(await engine.estimateEmbedding("fake/embed")).toEqual({ sections: 0, tokens: 0, ready: true });
  expect(await engine.status()).toMatchObject({ sections: 6, embedded: 6 });
  vault.write("New.md", "something new");
  await engine.configure(OFF);
  await engine.sync();
  expect((await engine.estimateEmbedding("fake/embed")).sections).toBe(1);
});

test("the estimate is for the model asked about, whichever one was used last", async () => {
  const { engine } = await engineFor(NOTES, ON);
  const other = await engine.estimateEmbedding("other/embed");
  expect(other.sections).toBe(4);
  expect(other.tokens).toBeGreaterThan(30);
  await engine.configure(OFF);
  expect(await engine.estimateEmbedding("other/embed")).toEqual(other);
  expect((await engine.estimateEmbedding("fake/embed")).sections).toBe(0);
});

test("the estimate isn't ready until every note has been read once", async () => {
  const vault = new FakeFolder({ ...many(400), "Private/x.md": "diary" });
  const ready = async (e: EngineCore) => (await e.estimateEmbedding("fake/embed")).ready;
  const during: Promise<boolean>[] = [];
  const db = memoryDb();
  const engine: EngineCore = new EngineCore({ db, root: vault.handle, onStatus: (s) => s.state === "indexing" && during.push(ready(engine)) });
  await engine.configure({ ...OFF, excluded: ["Private"] });
  expect(await ready(engine)).toBe(false);
  vault.revoked = true;
  await engine.sync();
  expect(await ready(engine)).toBe(false);
  vault.revoked = false;
  await engine.sync();
  expect(during.length).toBeGreaterThan(2);
  expect(await Promise.all(during)).not.toContain(true);
  expect(await ready(engine)).toBe(true);
  // checking for changes, or losing the folder later, doesn't make the count wrong
  vault.revoked = true;
  await engine.sync();
  expect(await ready(engine)).toBe(true);
  vault.revoked = false;
  // a folder that is no longer left out hasn't been read yet
  await engine.configure(OFF);
  expect(await ready(engine)).toBe(false);
  await engine.sync();
  expect(await engine.estimateEmbedding("fake/embed")).toMatchObject({ sections: 401, ready: true });
  // the next visit can't know what changed since until it has looked
  const later = new EngineCore({ db, root: vault.handle });
  expect(await ready(later)).toBe(false);
  await later.sync();
  expect(await ready(later)).toBe(true);
});

test("a rebuild empties the count until it has read everything again", async () => {
  const { engine, seen } = await engineFor(many(400));
  const during: Promise<{ sections: number; ready: boolean }>[] = [];
  seen.push = (s) => (s.state === "indexing" && during.push(engine.estimateEmbedding("fake/embed")), 0);
  await engine.rebuild();
  for (const { sections, ready } of await Promise.all(during)) expect(ready && sections < 400, String(sections)).toBe(false);
  expect(await engine.estimateEmbedding("fake/embed")).toMatchObject({ sections: 400, ready: true });
});

test("a busy or failing service is retried, then left for the next update to continue", async () => {
  let down = true;
  let served = 0;
  calls = stubEmbeddings(() => (served >= 2 && down ? error(429, "slow down") : (served++, null)));
  const { engine } = await engineFor(many(300), ON);
  const stopped = await engine.status();
  expect(stopped.state).toBe("error");
  expect(stopped.message).toMatch(/busy/);
  expect(stopped.embedded).toBeGreaterThan(0);
  expect(stopped.embedded).toBeLessThan(300);
  expect((await engine.search("car", { mode: "keyword" })).length).toBeGreaterThan(0);

  down = false;
  calls.length = 0;
  await engine.sync();
  await engine.settled();
  expect(await engine.status()).toMatchObject({ state: "idle", embedded: 300 });
  expect(sentTexts(calls)).toHaveLength(300 - stopped.embedded);
});

test("settings don't wait for a retry that is still counting down", async () => {
  calls = stubEmbeddings(() => error(429, "slow down"));
  const vault = new FakeFolder(NOTES);
  const engine = new EngineCore({ db: memoryDb(), root: vault.handle, wait: () => new Promise(() => {}) });
  await engine.configure(ON);
  await engine.sync();
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  await engine.configure(OFF);
  expect(await engine.status()).toMatchObject({ state: "idle" });
});

/** An engine whose first request failed, and that waits for `carryOn` before it tries again. */
async function waitingToRetry(files: Record<string, string>) {
  calls = stubEmbeddings((_, n) => (n === 1 ? error(503, "try later") : null));
  const vault = new FakeFolder(files);
  const db = memoryDb();
  let carryOn: (() => void) | undefined;
  const engine = new EngineCore({ db, root: vault.handle, wait: () => new Promise((r) => (carryOn = r)) });
  await engine.configure(ON);
  await engine.sync();
  await vi.waitFor(() => expect(carryOn).toBeDefined());
  return { engine, vault, db, carryOn: carryOn! };
}

test("a retry sends only what is still in the vault as it was, and nothing is paid for twice", async () => {
  const files = { "Work/car.md": "work car", "Work/old.md": "old words", "Work/gone.md": "deleted words", "Private/diary.md": "secret diary", "Copy.md": "work car" };
  const { engine, vault, carryOn } = await waitingToRetry(files);
  expect(sentTexts(calls)).toHaveLength(5);

  await engine.configure({ ...ON, excluded: ["Private"] });
  vault.write("Work/old.md", "new words");
  vault.files.delete("Work/gone.md");
  await engine.sync();
  carryOn();
  await engine.settled();
  expect(sentTexts(calls.slice(1)).sort()).toEqual(["Copy\n\nwork car", "car\n\nwork car", "old\n\nnew words"]);
  expect(await engine.status()).toMatchObject({ state: "idle", sections: 3, embedded: 3 });

  const before = calls.length;
  await engine.configure(ON);
  await engine.sync();
  await engine.settled();
  expect(sentTexts(calls.slice(before))).toEqual(["diary\n\nsecret diary"]);
});

test("a retry with nothing left to send sends nothing", async () => {
  const { engine, carryOn } = await waitingToRetry({ "Private/diary.md": "secret diary" });
  await engine.configure({ ...ON, excluded: ["Private"] });
  carryOn();
  await engine.settled();
  expect(calls).toHaveLength(1);
  expect(await engine.status()).toMatchObject({ state: "idle", sections: 0, embedded: 0 });
});

test("when notes that were left out can't be taken out of the index, sending stops", async () => {
  const { engine, db, carryOn } = await waitingToRetry({ "Work/car.md": "work car", "Private/diary.md": "secret diary" });
  vi.spyOn(db, "transaction").mockImplementationOnce(() => {
    throw new Error("database or disk is full");
  });
  await expect(engine.configure({ ...ON, excluded: ["Private"] })).rejects.toThrow(/full/);
  carryOn();
  await engine.settled();
  expect(calls).toHaveLength(1);
  await engine.sync();
  await engine.settled();
  expect(sentTexts(calls.slice(1))).toEqual(["car\n\nwork car"]);
});

test("a short outage is waited out", async () => {
  calls = stubEmbeddings((_, n) => (n === 1 ? error(503, "try later") : n === 2 ? error(429, "slow down") : null));
  const { engine } = await engineFor(NOTES, ON);
  expect(await engine.status()).toMatchObject({ state: "idle", embedded: 4 });
});

test.each([
  [401, "User not found.", "key", /rejected your key.*questions can't be answered.*Replace the key/],
  [402, "Insufficient credits", "credit", /credit has run out.*paid models/],
  [403, "Key limit exceeded (total limit). Manage it using https://openrouter.ai/settings/keys", "credit", /spending limit/],
  [403, "Your input was flagged", "provider", /refused the request.*flagged/],
  [404, "No endpoints found matching your data policy", "provider", /fake doesn't promise not to train/],
  [404, "No allowed providers are available for the selected model.", "provider", /isn't available from fake/],
  [404, "No endpoints found for fake/embed", "provider", /isn't available from fake/],
])("a %i (%s) stops after one request, says what it is about, and search by words still works", async (status, message, problem, expected) => {
  calls = stubEmbeddings(() => error(status, message));
  const { engine, seen } = await engineFor(many(300), ON);
  expect(calls).toHaveLength(1);
  expect(await engine.status()).toMatchObject({ state: "error", problem, notes: 300, embedded: 0, message: expect.stringMatching(expected) });
  expect((await engine.status()).message).toMatch(/Search by words still works\.$/);
  expect(seen.at(-1)).toMatchObject({ state: "error", problem });
  expect((await engine.search("car")).length).toBeGreaterThan(0);
});

test.each([
  ["the network is down", () => { throw new TypeError("Failed to fetch"); }, "network", /Couldn't reach OpenRouter/],
  ["OpenRouter is busy", () => error(429, "slow down"), "network", /busy/],
  ["the company is down", () => error(503, "no provider"), "provider", /isn't available from fake/],
])("when %s, the status says so and the next update carries on", async (_, answer, problem, expected) => {
  calls = stubEmbeddings(answer);
  const { engine } = await engineFor(NOTES, ON);
  expect(await engine.status()).toMatchObject({ state: "error", problem, message: expect.stringMatching(expected) });
  calls = stubEmbeddings();
  await engine.sync();
  await engine.settled();
  expect(await engine.status()).toMatchObject({ state: "idle", embedded: 4 });
  expect((await engine.status()).problem).toBeUndefined();
});

test("only the companies agreed to may receive anything, for notes and questions alike", async () => {
  const { engine } = await engineFor(NOTES, { ...ON, embedding: { ...ON.embedding!, providers: ["fake", "spare"] } });
  await engine.search("automobile");
  expect(calls.length).toBeGreaterThan(1);
  for (const { body } of calls) expect(body.provider).toEqual({ only: ["fake", "spare"], data_collection: "deny" });
  // another company is another agreement
  calls = stubEmbeddings();
  await engine.configure({ ...ON, embedding: { ...ON.embedding!, providers: ["spare"] } });
  await engine.search("physician");
  expect(calls.map((c) => c.body.provider.only)).toEqual([["spare"]]);
});

test("with no company agreed to, nothing is sent", async () => {
  const { engine } = await engineFor(NOTES, { ...ON, embedding: { ...ON.embedding!, providers: [] } });
  expect(await engine.status()).toMatchObject({ state: "error", problem: "provider", embedded: 0, message: expect.stringMatching(/agree/) });
  await engine.search("automobile");
  // also when the notes were prepared earlier, so only the question would go out
  await engine.configure(ON);
  await engine.settled();
  calls = stubEmbeddings();
  await engine.configure({ ...ON, embedding: { ...ON.embedding!, providers: [] } });
  await engine.search("automobile");
  await expect(embedBatch({ ...ON.embedding!, providers: [] }, () => ["a"])).rejects.toThrow(/agree/);
  expect(calls).toEqual([]);
});

test("one text the model refuses doesn't hold up the others", async () => {
  calls = stubEmbeddings((body) => (body.input.some((t: string) => t.includes("poison")) ? error(400, "input too long") : null));
  const { engine } = await engineFor({ ...many(20), "bad.md": "poison" }, ON);
  expect(await engine.status()).toMatchObject({ state: "idle", sections: 21, embedded: 20 });
});

test("a model that accepts nothing stops quickly", async () => {
  calls = stubEmbeddings(() => error(400, "fake/embed is not a valid model ID"));
  const { engine } = await engineFor(many(200), ON);
  expect(calls.length).toBeLessThan(5);
  expect((await engine.status()).message).toMatch(/not a valid model ID/);
});

test("if the question can't be embedded, keyword results come back", async () => {
  const { engine } = await engineFor(NOTES, ON);
  calls = stubEmbeddings(() => error(500, "down"));
  expect((await engine.search("onion"))[0]).toMatchObject({ path: "Food.md", via: ["keyword"] });
});

test("changing the model embeds again, and switching back is free", async () => {
  const { engine } = await engineFor(NOTES, ON);
  calls.length = 0;
  await engine.configure({ ...ON, embedding: { ...ON.embedding!, model: "other/embed" } });
  await engine.settled();
  expect(calls.every((c) => c.body.model === "other/embed")).toBe(true);
  expect(sentTexts(calls)).toHaveLength(4);
  calls.length = 0;
  await engine.configure(ON);
  await engine.settled();
  expect(calls).toEqual([]);
  expect((await engine.status()).embedded).toBe(4);
  expect((await engine.search("automobile"))[0].path).toBe("Car.md");
  // only the last two models are kept
  for (const model of ["other/embed", "third/embed"]) {
    await engine.configure({ ...ON, embedding: { ...ON.embedding!, model } });
    await engine.settled();
  }
  calls.length = 0;
  await engine.configure(ON);
  await engine.settled();
  expect(sentTexts(calls)).toHaveLength(4);
});

test("progress counts up to every section", async () => {
  const { seen } = await engineFor({ ...many(300), "copy.md": "Note 1 about the car" }, ON);
  const counts = seen.filter((s) => s.state === "embedding").map((s) => s.embedded);
  expect(counts).toEqual([...counts].sort((a, b) => a - b));
  expect(new Set(counts).size).toBeGreaterThan(3);
  expect(seen.at(-1)).toMatchObject({ state: "idle", sections: 301, embedded: 301 });
});

test("similar notes are found by meaning", async () => {
  const { engine } = await engineFor({ ...NOTES, "Parking.md": "Where the automobile sleeps" }, ON);
  expect((await engine.related("Car.md"))[0]).toEqual({ path: "Parking.md", title: "Parking", why: "similar" });
});

test("answers are matched to texts by index, and a short answer is refused", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] }));
  const cfg = ON.embedding!;
  expect(await embedBatch(cfg, () => ["a", "b"])).toEqual([[1, 0], [0, 1]]);
  await expect(embedBatch(cfg, () => ["a", "b", "c"], { wait: async () => {} })).rejects.toThrow();
});

test("every section is sent with the name of its note, once", async () => {
  const { engine } = await engineFor(
    {
      "Projects/Fjord launch.md": "We chose the second option.\n\n## Budget\nTwelve thousand.",
      "Garden.md": "# Garden\nPlant the beans.",
      "Log.md": "# The big log\n\n## Garden\nWatered it.",
    },
    ON,
  );
  await engine.settled();
  expect(sentTexts(calls).sort()).toEqual([
    "Fjord launch\n\nBudget\n\n## Budget\nTwelve thousand.",
    "Fjord launch\n\nWe chose the second option.",
    "Garden\n\n# Garden\nPlant the beans.",
    "The big log > Garden\n\n# The big log\n\n## Garden\nWatered it.",
  ]);
});

test("renaming a note sends that note again, and moving it sends nothing", async () => {
  const { engine, vault: folder } = await engineFor({ "Fjord.md": "We chose the second option.", "Other.md": "Paint the fence." }, ON);
  await engine.settled();
  calls.length = 0;
  const move = (from: string, to: string) => {
    folder.write(to, folder.files.get(from)!.text);
    folder.files.delete(from);
  };
  move("Fjord.md", "Work/Fjord.md");
  await engine.sync();
  await engine.settled();
  expect(sentTexts(calls)).toEqual([]);
  move("Work/Fjord.md", "Work/Harbour.md");
  await engine.sync();
  await engine.settled();
  expect(sentTexts(calls)).toEqual(["Harbour\n\nWe chose the second option."]);
});
