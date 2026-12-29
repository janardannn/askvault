/** The browser's calls to the askvault server. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PACKED, type Item, type ItemList } from "@/lib/api";
import { askOpenRouter, call, eachLine, remote, ServerProblem } from "@/lib/remote";
import { FakeServer } from "./fake-server";

let server: FakeServer;
beforeEach(() => {
  server = new FakeServer();
  vi.stubGlobal("fetch", server.fetch);
});
afterEach(() => vi.unstubAllGlobals());

const save = (over = {}) => ({ kind: "chat" as const, id: "a", base: 0, data: { words: ["one"] }, token: "t1", ...over });

describe("items", () => {
  it("lists everything first, and then brings the items one by one", async () => {
    server.put("chat", "a", { words: ["one"] }, 1);
    server.put("chat", "b", { words: ["two"] }, 2);
    server.delete("chat", "c");
    const said: unknown[] = [];
    await remote.items(["chat"], (list: ItemList) => said.push(list.versions.map((v) => v.id)), (item: Item) => said.push(item.data));
    expect(said).toEqual([["a", "b", "c"], { words: ["two"] }, { words: ["one"] }]);
  });

  it("says so when the answer ends early, instead of taking it for everything", async () => {
    for (const id of ["a", "b", "c"]) server.put("chat", id, { words: [id] });
    server.breakAfter = 2;
    const came: string[] = [];
    await expect(remote.items(["chat"], () => {}, (item) => came.push(item.id))).rejects.toMatchObject({ name: "ServerProblem", code: "offline" });
    expect(came.length).toBeLessThan(3);
  });

  it("asks for versions alone, and for some items", async () => {
    server.put("chat", "a", { words: ["one"] });
    expect((await remote.versions(["chat"])).versions).toMatchObject([{ id: "a", version: 1 }]);
    expect(await remote.read([{ kind: "chat", id: "a" }, { kind: "chat", id: "none" }])).toMatchObject([{ id: "a", data: { words: ["one"] } }]);
    const asked = server.requests.length;
    expect(await remote.read([])).toEqual([]);
    expect(server.requests).toHaveLength(asked);
  });

  it("saves, tells of a clash, and packs what is large", async () => {
    expect(await remote.save(save())).toMatchObject({ saved: { version: 1 } });
    expect(await remote.save(save({ token: "t2" }))).toMatchObject({ clash: { now: { version: 1, data: { words: ["one"] } } } });
    const seen: RequestInit[] = [];
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => (seen.push(init), server.fetch(url, init)));
    const words = Array.from({ length: 40_000 }, (_, i) => `word ${i}`);
    expect(await remote.save(save({ base: 1, token: "t3", data: { words } }))).toMatchObject({ saved: { version: 2 } });
    expect(server.data("chat", "a").words).toHaveLength(40_000);
    expect(new Headers(seen[0].headers).get(PACKED)).toBe("gzip");
    expect((seen[0].body as Blob).size).toBeLessThan(JSON.stringify(words).length / 2);
  });

  it("doesn't send what is too large also when packed", async () => {
    const noise = Array.from({ length: 100 }, () => Buffer.from(crypto.getRandomValues(new Uint8Array(60_000))).toString("base64"));
    await expect(remote.save(save({ data: noise }))).rejects.toMatchObject({ code: "too-large" });
    expect(server.requests).toEqual([]);
  });
});

describe("problems", () => {
  it("passes on what the server says", async () => {
    server.problem = "signed-out";
    await expect(remote.me()).rejects.toMatchObject({ code: "signed-out", status: 401, message: "Made up: signed-out." });
  });

  it("doesn't take a problem for a clash", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ code: "no-database", message: "Made up." }, { status: 409 })); // the status of a clash
    await expect(remote.save(save())).rejects.toMatchObject({ code: "no-database", status: 409 });
  });

  it("tells a missing connection from an answer", async () => {
    server.offline = true;
    await expect(remote.me()).rejects.toMatchObject({ code: "offline", status: 0 });
  });

  it("takes a page from something in between for no answer", async () => {
    const page = () => new Response("<!doctype html><p>Sign in to the hotel's network</p>");
    vi.stubGlobal("fetch", async () => page());
    await expect(remote.me()).rejects.toBeInstanceOf(ServerProblem);
    await expect(remote.versions(["chat"])).rejects.toMatchObject({ code: "offline" });
    await expect(remote.read([{ kind: "chat", id: "a" }])).rejects.toMatchObject({ code: "offline" });
    await expect(remote.items(["chat"], () => {}, () => {})).rejects.toMatchObject({ code: "offline" });
    await expect(remote.save(save())).rejects.toMatchObject({ code: "offline" });
  });

  it("has a sentence also for an error without one", async () => {
    vi.stubGlobal("fetch", async () => new Response("Bad gateway", { status: 502 }));
    await expect(remote.me()).rejects.toMatchObject({ code: "failed", status: 502, message: expect.stringContaining("502") });
  });

  it("doesn't call something offline that was called off", async () => {
    const stop = new AbortController();
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => init.signal!.throwIfAborted());
    stop.abort();
    await expect(call("/api/me", { signal: stop.signal })).rejects.toMatchObject({ name: "AbortError" });
  });
});

it("reads lines that come in pieces, also with a letter cut in two", async () => {
  const bytes = new TextEncoder().encode('{"a":"Größe"}\n{"a":"two"}\n');
  const pieces = [bytes.slice(0, 9), bytes.slice(9, 20), bytes.slice(20)];
  const body = new ReadableStream({ start: (c) => (pieces.forEach((p) => c.enqueue(p)), c.close()) });
  const said: unknown[] = [];
  await eachLine(new Response(body), (v) => said.push(v));
  expect(said).toEqual([{ a: "Größe" }, { a: "two" }]);
});

describe("askOpenRouter", () => {
  const seen: { url: string; headers: Headers; body: unknown }[] = [];
  beforeEach(() => {
    seen.length = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo, init: RequestInit = {}) => {
      seen.push({ url: String(input instanceof Request ? input.url : input), headers: new Headers(init.headers ?? (input as Request).headers), body: init.body });
      return new Response("busy", { status: 429, headers: { "retry-after": "3" } });
    });
  });

  it("never sends a key, whatever the body is, and gives back the answer as it is", async () => {
    const headers = { authorization: "Bearer made-up", "content-type": "application/json" };
    const answers = [
      await askOpenRouter("/api/openrouter/chat/completions", { method: "POST", headers, body: "{}" }),
      await askOpenRouter("/api/openrouter/chat/completions", { method: "POST", headers, body: new Blob(["{}"]) }),
      await askOpenRouter("/api/openrouter/chat/completions", { headers }),
      await askOpenRouter(new Request("http://askvault.test/api/openrouter/embeddings", { headers })),
    ];
    expect(answers.map((a) => a.status)).toEqual([429, 429, 429, 429]);
    expect(answers[0].headers.get("retry-after")).toBe("3");
    for (const { headers } of seen) {
      expect(headers.get("authorization")).toBeNull();
      expect(headers.get("content-type")).toBe("application/json");
    }
  });

  it("packs a long one", async () => {
    await askOpenRouter("/api/openrouter/chat/completions", { method: "POST", body: JSON.stringify("word ".repeat(40_000)) });
    expect(seen[0].headers.get(PACKED)).toBe("gzip");
  });
});
