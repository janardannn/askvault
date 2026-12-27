import { beforeEach, expect, test, vi } from "vitest";
import { connect, type EnginePort } from "@/lib/engine/client";
import { EngineHost } from "@/lib/engine/host";
import type { Engine, EngineConfig, SectionHit } from "@/lib/engine/protocol";
import { Reranker } from "@/lib/engine/rerank";
import { serve } from "@/lib/engine/serve";
import { vaultTools } from "@/lib/engine/tools";
import { engineFor, fakeLocks, memoryDb, OFF, ON, ranking, RERANK, sharedFile, stubEmbeddings, stubRerank } from "./engine-fakes";
import { FakeFolder } from "./fake-vault";

/* eslint-disable @typescript-eslint/no-explicit-any */

const RANKED: EngineConfig = { ...OFF, rerank: RERANK };
const NOTES = {
  "Work/One.md": "launch launch launch plan",
  "Work/Two.md": "The launch has a second plan for the spring.",
  "Work/Three.md": "In the third week, after a lot of other things that take up room, the launch.",
};
const error = (status: number, message: string) => Response.json({ error: { code: status, message } }, { status });
const paths = (hits: SectionHit[]) => hits.map((h) => h.path);
const again = { rerank: true };

let calls: ReturnType<typeof stubRerank>;
beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("only the rerank model may be asked here");
  });
  calls = stubRerank();
});

/** A model that answers only when told to, so things can happen meanwhile. */
function slowModel() {
  let answer = () => {};
  const waiting = new Promise<void>((r) => (answer = r));
  calls = stubRerank(async (body) => (await waiting, ranking(...body.documents.map((_: string, i: number) => i).reverse())));
  return { answer, asked: () => vi.waitFor(() => expect(calls).toHaveLength(1)) };
}

// ---- when it is asked, and what it gets ---------------------------------------

test("nothing is sent unless it is turned on and the caller wants it", async () => {
  const { engine } = await engineFor(NOTES, OFF);
  const usual = paths(await engine.search("launch", again));
  await engine.configure({ ...OFF, rerank: null });
  await engine.search("launch", again);
  await engine.configure(RANKED);
  expect(paths(await engine.search("launch"))).toEqual(usual);
  await engine.findExact("launch");
  await engine.related("Work/One.md");
  await engine.sync();
  expect(calls).toEqual([]);
  expect(paths(await engine.search("launch", again))).toEqual([...usual].reverse());
  expect(calls).toHaveLength(1);
});

test("a request carries the question, each section with its note's name and headings, and only the companies agreed to", async () => {
  const image = "iVBORw0KGgo".repeat(30);
  const { engine } = await engineFor(
    { "Secret folder/Boat trip.md": `## Packing\nsocks for the ferry ![](data:image/png;base64,${image})`, "Ferry.md": "# Ferry\ntimes" },
    { ...OFF, rerank: { ...RERANK, providers: ["judge", "spare"] } },
  );
  await engine.search(" ferry ", again);
  expect(calls[0]).toMatchObject({ url: "https://openrouter.ai/api/v1/rerank", method: "POST", headers: { Authorization: "Bearer test" } });
  expect(calls[0].body).toEqual({
    model: "fake/rerank",
    query: "ferry",
    documents: ["Ferry\n\n# Ferry\ntimes", "Boat trip\n\nPacking\n\n## Packing\nsocks for the ferry ![](data:image/png;base64,)"],
    provider: { only: ["judge", "spare"], data_collection: "deny" },
  });
  await engine.configure({ ...OFF, rerank: { ...RERANK, allowTraining: true } });
  await engine.search("ferry", again);
  expect(calls[1].body.provider).toEqual({ only: ["judge"], data_collection: "allow" });
});

test("with no company agreed to, nothing is sent", async () => {
  const { engine } = await engineFor(NOTES, { ...OFF, rerank: { ...RERANK, providers: [] } });
  expect(await engine.search("launch", again)).toHaveLength(3);
  expect(calls).toEqual([]);
  expect((await engine.status()).rerankProblem).toMatch(/agreed.*usual order/);
});

test("one match, or none, isn't worth asking about", async () => {
  const { engine } = await engineFor({ "a.md": "launch", "b.md": "other", "c.md": "same text", "d/c.md": "same text" }, RANKED);
  expect(await engine.search("launch", again)).toHaveLength(1);
  expect(await engine.search("zebra", again)).toEqual([]);
  expect(await engine.search("same text", again)).toHaveLength(2); // two copies of one note
  expect(calls).toEqual([]);
});

test("at most 40 sections are sent, three per note, and only those inside the limits of the search", async () => {
  const long = Array.from({ length: 9 }, (_, i) => `## Launch ${i}\n${"launch details and more ".repeat(30)}`).join("\n");
  const { engine } = await engineFor(
    {
      ...Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`Work/${i}.md`, `launch number ${i}`])),
      "Work/Long.md": long, "Private/x.md": "launch secret", "Home/y.md": "launch at home",
    },
    { ...RANKED, excluded: ["Private"] },
  );
  const hits = await engine.search("launch", { ...again, filters: { folder: "Work" }, limit: 60 });
  const sent: string[] = calls[0].body.documents;
  expect(sent).toHaveLength(40);
  expect(sent.filter((t) => t.startsWith("Long\n")).length).toBeLessThanOrEqual(3);
  expect(sent.join()).not.toMatch(/secret|at home/);
  // more than the model gets to see can still be asked for: the rest follows
  expect(hits).toHaveLength(60);
  expect(new Set(hits.map((h) => `${h.path}:${h.startLine}`)).size).toBe(60);
});

// ---- the order that comes back --------------------------------------------------

test("the model's order comes first, what it left out follows, and then the list is cut", async () => {
  const { engine } = await engineFor({ ...NOTES, "Work/Four.md": "launch, four", "Work/Five.md": "launch, five, at last" }, RANKED);
  const usual = await engine.search("launch", { limit: 5 });
  calls = stubRerank(() => ranking(3, 1));
  const hits = await engine.search("launch", { ...again, limit: 5 });
  expect(paths(hits)).toEqual([3, 1, 0, 2, 4].map((i) => usual[i].path));
  expect(hits.map((h) => h.score)).toEqual(usual.map((h) => h.score)); // still best first
  expect(paths(await engine.search("launch", { ...again, limit: 1 }))).toEqual([usual[3].path]);
});

test("the best of 40 is found even when only a few are asked for", async () => {
  const { engine } = await engineFor(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`${i}.md`, `launch ${i}`])), RANKED);
  const last = (await engine.search("launch", { limit: 30 })).at(-1)!;
  expect(paths(await engine.search("launch", { ...again, limit: 2 }))[0]).toBe(last.path);
});

test("an answer that makes no sense changes nothing", async () => {
  const { engine } = await engineFor(NOTES, RANKED);
  const usual = paths(await engine.search("launch"));
  const odd = [
    {}, null, [], { results: "x" }, { results: [] }, { results: [null, {}, { index: 99 }, { index: -1 }, { index: "0" }, { index: 0.5 }] },
    { error: { code: 502, message: "down" } },
  ];
  for (const body of odd) {
    calls = stubRerank(() => Response.json(body));
    expect(paths(await engine.search("launch", again)), JSON.stringify(body)).toEqual(usual);
  }
  calls = stubRerank(() => new Response("<html>"));
  expect(paths(await engine.search("launch", again))).toEqual(usual);
  calls = stubRerank(() => ranking(2, 2, 7, 0));
  expect(paths(await engine.search("launch", again))).toEqual([usual[2], usual[0], usual[1]]);
  expect((await engine.status()).rerankProblem).toBeUndefined();
});

test("it works together with search by meaning", async () => {
  const embeddings = stubEmbeddings();
  calls = stubRerank();
  const { engine } = await engineFor({ "Car.md": "The vehicle needs brakes.", "Trip.md": "An automobile tour" }, { ...ON, rerank: RERANK });
  const usual = await engine.search("automobile");
  expect(usual).toHaveLength(2);
  const hits = await engine.search("automobile", again);
  expect(paths(hits)).toEqual(paths(usual).reverse());
  expect(hits.find((h) => h.path === "Car.md")!.via).toEqual(["meaning"]);
  expect(embeddings.every((c) => c.url.endsWith("/embeddings"))).toBe(true);
});

test("asking the same again costs nothing, until a section changes", async () => {
  const { engine, vault } = await engineFor(NOTES, RANKED);
  const first = paths(await engine.search("launch", again));
  expect(paths(await engine.search("launch", { ...again, limit: 2 }))).toEqual(first.slice(0, 2));
  expect(calls).toHaveLength(1);
  await engine.search("launch plan", again);
  expect(calls).toHaveLength(2);
  vault.write("Work/One.md", "launch launch launch, and a new plan");
  await engine.sync();
  await engine.search("launch", again);
  expect(calls).toHaveLength(3);
  expect(calls[2].body.documents.join()).toContain("a new plan");
});

// ---- when it doesn't work ----------------------------------------------------------

test.each([
  ["the network is down", () => { throw new TypeError("Failed to fetch"); }],
  ["OpenRouter is busy", () => error(429, "slow down")],
  ["the company is down", () => error(503, "no provider")],
  ["the request took too long over there", () => error(408, "timeout")],
])("when %s, the usual order comes back and the next search tries again", async (_, answer) => {
  const { engine } = await engineFor(NOTES, RANKED);
  const usual = paths(await engine.search("launch"));
  calls = stubRerank(answer);
  expect(paths(await engine.search("launch", again))).toEqual(usual);
  expect(calls).toHaveLength(1); // one try
  expect((await engine.status()).rerankProblem).toBeUndefined();
  calls = stubRerank();
  expect(paths(await engine.search("launch", again))).toEqual([...usual].reverse());
});

test("a model that takes too long isn't waited for", async () => {
  calls = stubRerank((_body, _n, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))));
  const reranker = new Reranker(RERANK, 20);
  expect(await reranker.places("q", ["a", "b"])).toBeNull();
  expect(reranker.problem).toBeNull();
  calls = stubRerank();
  expect([...(await reranker.places("q", ["a", "b"]))!.keys()]).toEqual(["b", "a"]);
});

test("a search that a content filter objects to keeps the usual order, and the next one is asked about again", async () => {
  const { engine } = await engineFor(NOTES, RANKED);
  const usual = paths(await engine.search("launch"));
  calls = stubRerank(() => error(403, "Your input was flagged"));
  expect(paths(await engine.search("launch", again))).toEqual(usual);
  expect((await engine.status()).rerankProblem ?? null).toBeNull();
  await engine.search("launch plan", again);
  expect(calls).toHaveLength(2);
});

test.each([
  [401, "User not found.", /rejected your key/],
  [402, "Insufficient credits", /^OpenRouter credit has run out, so matches are in the usual order\.$/],
  [403, "Key limit exceeded (total limit). Manage it using https://openrouter.ai/settings/keys", /spending limit/],
  [403, "This model is not for you", /fake\/rerank refused.*not for you/],
  [404, "No endpoints found matching your data policy", /judge doesn't promise not to train/],
  [404, "No allowed providers are available for the selected model.", /isn't available from judge/],
  [400, "fake/rerank is not a valid model ID", /fake\/rerank refused.*not a valid model ID/],
])("a %i (%s) stops after one request and says why, until the setting changes", async (status, message, expected) => {
  const { engine, seen } = await engineFor(NOTES, RANKED);
  const usual = paths(await engine.search("launch"));
  calls = stubRerank(() => error(status, message));
  expect(paths(await engine.search("launch", again))).toEqual(usual);
  await engine.search("launch plan", again);
  await engine.configure(structuredClone(RANKED)); // the same settings, as on every return to the page
  await engine.sync();
  await engine.search("launch spring", again);
  expect(calls).toHaveLength(1);
  expect(await engine.status()).toMatchObject({ state: "idle", rerankProblem: expect.stringMatching(expected) });
  expect((await engine.status()).rerankProblem).toMatch(/matches are in the usual order\.$/i);
  expect(seen.at(-1)!.rerankProblem).toMatch(expected);

  calls = stubRerank();
  await engine.configure({ ...RANKED, rerank: { ...RERANK, model: "other/rerank" } });
  expect((await engine.status()).rerankProblem).toBeUndefined();
  expect(seen.at(-1)!.rerankProblem).toBeUndefined();
  expect(paths(await engine.search("launch", again))).toEqual([...usual].reverse());
});

test("the page hears about a refusal without having to ask", async () => {
  const { engine, seen } = await engineFor(NOTES, RANKED);
  calls = stubRerank(() => error(402, "Insufficient credits"));
  const before = seen.length;
  await engine.search("launch", again);
  expect(seen.slice(before)).toMatchObject([{ state: "idle", rerankProblem: expect.stringMatching(/credit/) }]);
});

test("a refusal inside an answer that looks fine counts too", async () => {
  const { engine } = await engineFor(NOTES, RANKED);
  calls = stubRerank(() => Response.json({ error: { code: 402, message: "Insufficient credits" } }));
  await engine.search("launch", again);
  expect((await engine.status()).rerankProblem).toMatch(/credit/);
});

// ---- settings and notes that change while a request is out ------------------------------

test("turning it off counts at once, also for an answer that is still on its way", async () => {
  const { engine } = await engineFor(NOTES, RANKED);
  const usual = paths(await engine.search("launch"));
  const slow = slowModel();
  const search = engine.search("launch", again);
  await slow.asked();
  await engine.configure(OFF);
  slow.answer();
  expect(paths(await search)).toEqual(usual);
  // and a late refusal says nothing about the new setting
  let refuse = () => {};
  const waiting = new Promise<void>((r) => (refuse = r));
  calls = stubRerank(async () => (await waiting, error(402, "Insufficient credits")));
  await engine.configure(RANKED);
  const refused = engine.search("launch", again);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  await engine.configure({ ...RANKED, rerank: { ...RERANK, model: "other/rerank" } });
  refuse();
  await refused;
  expect((await engine.status()).rerankProblem).toBeUndefined();
});

test("turning it off doesn't wait for a model that never answers", async () => {
  const { engine } = await engineFor(NOTES, RANKED);
  calls = stubRerank((_body, _n, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))));
  const search = engine.search("launch", again);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  const start = Date.now();
  await engine.configure(OFF);
  expect(await search).toHaveLength(3);
  expect(Date.now() - start).toBeLessThan(1000);
});

test("a folder left out while a request is out doesn't come back with the answer", async () => {
  const { engine } = await engineFor({ ...NOTES, "Private/diary.md": "launch diary" }, RANKED);
  const slow = slowModel();
  const search = engine.search("launch", again);
  await slow.asked();
  await engine.configure({ ...RANKED, excluded: ["Private"] });
  slow.answer();
  const found = paths(await search);
  expect(found).toHaveLength(3);
  expect(found.join()).not.toContain("Private");
});

test("what is sent is what is allowed at that moment, not when the search began", async () => {
  const embeddings = stubEmbeddings();
  const { engine } = await engineFor({ ...NOTES, "Private/diary.md": "launch diary" }, { ...ON, rerank: RERANK });
  let answer = () => {};
  const waiting = new Promise<void>((r) => (answer = r));
  const reply = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => (await waiting, reply(url, init)));
  calls = stubRerank();
  const before = embeddings.length;
  const search = engine.search("launch", again); // now waiting for the question's own vector
  await engine.configure({ ...ON, rerank: RERANK, excluded: ["Private"] });
  answer();
  expect(paths(await search).join()).not.toContain("Private");
  expect(embeddings.length).toBeGreaterThan(before);
  expect(calls).toHaveLength(1);
  expect(calls[0].body.documents.join()).not.toContain("diary");
});

test("a left-out folder that can't be taken out of the index is neither sent nor shown", async () => {
  const { engine, db } = await engineFor({ ...NOTES, "Private/diary.md": "launch diary" }, RANKED);
  vi.spyOn(db, "transaction").mockImplementationOnce(() => {
    throw new Error("database or disk is full");
  });
  await expect(engine.configure({ ...RANKED, excluded: ["Private"] })).rejects.toThrow(/full/);
  const hits = await engine.search("launch", again);
  expect(calls).toHaveLength(1);
  expect(calls[0].body.documents.join()).not.toContain("diary");
  expect(hits).toHaveLength(3);
  expect(paths(hits).join()).not.toContain("Private");
});

test("notes that change or go while a request is out are read again", async () => {
  const { engine, vault } = await engineFor(NOTES, RANKED);
  const usual = paths(await engine.search("launch"));
  const slow = slowModel();
  const search = engine.search("launch", again);
  await slow.asked();
  vault.files.delete(usual[2]);
  vault.write(usual[0], "launch launch launch, rewritten");
  await engine.sync();
  await engine.rebuild(); // gives every section another number
  slow.answer();
  const hits = await search;
  expect(paths(hits)).toEqual([usual[1], usual[0]]);
  expect(hits[1].text).toContain("rewritten");
});

test("search by meaning turned off meanwhile stays off for that answer", async () => {
  stubEmbeddings();
  const { engine } = await engineFor({ "Car.md": "The vehicle needs brakes.", "Trip.md": "An automobile tour" }, { ...ON, rerank: RERANK });
  const slow = slowModel();
  const search = engine.search("automobile", again);
  await slow.asked();
  await engine.configure(RANKED);
  slow.answer();
  expect(paths(await search)).toEqual(["Trip.md"]);
});

test("turning it on or off starts nothing over", async () => {
  const embeddings = stubEmbeddings();
  calls = stubRerank();
  const { engine, vault, seen } = await engineFor(NOTES, ON);
  const [sent, reads, reports] = [embeddings.length, vault.reads, seen.length];
  for (const rerank of [RERANK, null, { ...RERANK, model: "other/rerank" }]) {
    await engine.configure({ ...ON, rerank });
    await engine.sync();
    await engine.settled();
  }
  expect([embeddings.length, vault.reads]).toEqual([sent, reads]);
  expect(seen.slice(reports).map((s) => s.state)).not.toContain("indexing");
  expect(seen.slice(reports).map((s) => s.state)).not.toContain("embedding");
});

test("it doesn't interrupt notes that are being prepared for search by meaning", async () => {
  const embeddings = stubEmbeddings();
  const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`${i}.md`, `note ${i}`]));
  const { engine } = await engineFor(many, OFF);
  await engine.configure(ON);
  await engine.configure({ ...ON, rerank: RERANK });
  await engine.settled();
  expect(await engine.status()).toMatchObject({ state: "idle", embedded: 200 });
  expect(embeddings.flatMap((c) => c.body.input)).toHaveLength(200);
});

// ---- who asks for it -----------------------------------------------------------------

test("the assistant's search asks for it, inside the user's limits, and nothing else does", async () => {
  const { engine } = await engineFor({ ...NOTES, "Home/x.md": "launch at home" }, RANKED);
  const tools = vaultTools(engine as unknown as Engine, () => ({ folder: "Work" })) as any;
  const usual = paths(await engine.search("launch", { filters: { folder: "Work" } }));
  expect(paths(await tools.search_notes.execute({ query: "launch" }, {}))).toEqual([...usual].reverse());
  expect(calls).toHaveLength(1);
  expect(calls[0].body.documents.join()).not.toContain("at home");
  await tools.find_exact.execute({ text: "launch" }, {});
  await tools.list_notes.execute({}, {});
  await tools.read_note.execute({ path: "Work/One.md" }, {});
  await tools.related_notes.execute({ path: "Work/One.md" }, {});
  expect(calls).toHaveLength(1);
});

test("the setting reaches the engine through the worker, and a tab without the index sends nothing", async () => {
  const locks = fakeLocks();
  const { store } = sharedFile();
  const root = new FakeFolder(NOTES).handle;
  /** The page and the worker, talking through copies as they would in Chrome. */
  const tab = async () => {
    const port: EnginePort = { postMessage() {}, onmessage: null, onerror: null, terminate() {} };
    const post = (m: unknown) => port.onmessage?.({ data: structuredClone(m) } as MessageEvent);
    const host = new EngineHost({ root, vaultId: "v", locks, store: store(), onStatus: (status) => post({ status }), grace: 5 });
    await host.start();
    const receive = serve(host, (reply) => queueMicrotask(() => post(reply)));
    port.postMessage = (m) => void receive(structuredClone(m) as any);
    return connect(port);
  };
  const one = await tab();
  const two = await tab();
  await one.configure(RANKED);
  await two.configure(RANKED);
  await one.sync();
  const usual = paths(await one.search("launch"));
  await expect(two.search("launch", again)).rejects.toThrow(/another tab/);
  expect(calls).toEqual([]);
  expect(paths(await one.search("launch", again))).toEqual([...usual].reverse());
  // the other tab takes over in the middle of a request, with the setting it was given
  const slow = slowModel();
  const cut = one.search("launch plan", again);
  const refused = expect(cut).rejects.toThrow(/another tab/);
  await slow.asked();
  await two.takeOver();
  slow.answer();
  await refused;
  expect(paths(await two.search("launch", again))).toEqual([...usual].reverse());
});

test("a closed engine doesn't touch its database when a late answer arrives", async () => {
  const db = memoryDb();
  const { engine } = await engineFor(NOTES, RANKED, db);
  const slow = slowModel();
  const search = engine.search("launch", again);
  const closed = expect(search).rejects.toThrow(/closed/);
  await slow.asked();
  engine.close();
  db.close();
  slow.answer();
  await closed;
});
