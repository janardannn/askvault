/** The way to OpenRouter: passing on, the lists of models, and "Connect OpenRouter". A server on this computer stands in for OpenRouter. */
import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import * as callback from "@/app/api/connect/openrouter/callback/route";
import * as start from "@/app/api/connect/openrouter/route";
import * as one from "@/app/api/models/[...id]/route";
import * as list from "@/app/api/models/route";
import * as key from "@/app/api/me/key/route";
import { POST } from "@/app/api/openrouter/[...path]/route";
import { PACKED, PASSED_ON } from "@/lib/api";
import { explainError, settingsFor } from "@/lib/errors";
import { forgetModels } from "@/lib/server/openrouter";
import { setServer } from "@/lib/server/request";
import { ask, fakeServer, SITE, standIn, testEnv, type Asked } from "./server-fakes";

const KEY = "sk-or-v1-made-up-0123456789-abcd";
let answer: (asked: Asked, response: ServerResponse) => void | Promise<void>;
const openRouter = await standIn((asked, response) => answer(asked, response));
afterAll(() => {
  setServer(null);
  openRouter.stop();
});

let server: ReturnType<typeof fakeServer>;
beforeEach(async () => {
  openRouter.asked.length = 0;
  forgetModels();
  answer = (_, response) => void response.writeHead(200, { "content-type": "application/json" }).end('{"fine":true}');
  server = fakeServer("/nowhere", { a: {}, b: {} }, testEnv({ openrouter: openRouter.url }));
  await server.accounts.setKey("a", { value: KEY, connected: false, expiresAt: null });
  setServer(server);
});

describe("passing on", () => {
  const send = (path: string, more: Parameters<typeof ask>[3] = { json: { model: "x/y" } }, who: string | null = "a") => POST(ask(who, "POST", `/api/openrouter/${path}`, more));

  test("the body arrives as it was, with the key, and with nothing about the person or the browser", async () => {
    const text = '{"model": "x/y",   "messages": ["Tidewheel ü"]}';
    for (const path of PASSED_ON) {
      const response = await send(path, { body: text, headers: { cookie: "who=a; other=marked", "user-agent": "Marked", referer: "https://marked.example.com", "x-forwarded-for": "198.51.100.9", "accept-language": "marked", authorization: "Bearer marked", "x-title": "marked", "http-referer": "marked" } });
      expect([response.status, await response.json()]).toEqual([200, { fine: true }]);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
    expect(openRouter.asked.map((a) => `${a.method} ${a.url}`)).toEqual(PASSED_ON.map((path) => `POST /api/v1/${path}`));
    for (const { headers, body } of openRouter.asked) {
      expect(body).toBe(text);
      expect(headers).toMatchObject({ authorization: `Bearer ${KEY}`, "content-type": "application/json", "x-title": "askvault" });
      expect(JSON.stringify(headers)).not.toMatch(/marked|198\.51|askvault\.example/i);
    }
  });

  test("a packed body is unpacked first", async () => {
    const text = JSON.stringify({ messages: "x".repeat(5_000_000) });
    await send("chat/completions", { body: gzipSync(text) as Uint8Array<ArrayBuffer>, headers: { [PACKED]: "gzip" } });
    expect(openRouter.asked[0].body).toBe(text);
    expect(openRouter.asked[0].headers).not.toHaveProperty(PACKED);
  });

  test("an answer comes on piece by piece, and not only at its end", async () => {
    let finish = () => {};
    answer = (_, response) => {
      response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "set-cookie": "x=1", "x-secret": "1" });
      response.write("data: one\n\n");
      finish = () => void response.end("data: two\n\n");
    };
    const response = await send("chat/completions");
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(response.headers.has("set-cookie") || response.headers.has("x-secret")).toBe(false);
    const reader = response.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: one\n\n");
    finish();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: two\n\n");
    expect((await reader.read()).done).toBe(true);
  });

  test("when the page goes, OpenRouter is told to stop, before an answer and in the middle of one", async () => {
    let stopped = 0;
    answer = (_, response) => {
      response.on("close", () => void stopped++);
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write("data: one\n\n");
    };
    const reader = (await send("chat/completions")).body!.getReader();
    await reader.read();
    await reader.cancel();
    await vi.waitFor(() => expect(stopped).toBe(1));

    answer = (_, response) => void response.on("close", () => void stopped++);
    const gone = new AbortController();
    const waiting = POST(new Request(ask("a", "POST", "/api/openrouter/chat/completions", { json: {} }), { signal: gone.signal }));
    await vi.waitFor(() => expect(openRouter.asked).toHaveLength(2));
    gone.abort();
    await waiting;
    await vi.waitFor(() => expect(stopped).toBe(2));
  });

  test("OpenRouter's errors come back as they are, with the time to wait", async () => {
    answer = (_, response) => void response.writeHead(429, { "content-type": "application/json", "retry-after": "7" }).end('{"error":{"code":429,"message":"Slow down"}}');
    const response = await send("chat/completions");
    expect([response.status, response.headers.get("retry-after"), await response.json()]).toEqual([429, "7", { error: { code: 429, message: "Slow down" } }]);
  });

  test("an answer can't become a page of askvault, or lead somewhere else", async () => {
    answer = (_, response) => void response.writeHead(200, { "content-type": "text/html" }).end("<script>alert(1)</script>");
    expect((await send("chat/completions")).headers.get("content-type")).toBe("text/plain; charset=utf-8");
    answer = (_, response) => void response.writeHead(302, { location: "http://169.254.169.254/" }).end();
    expect((await send("chat/completions")).status).toBe(502);
  });

  test("without a key, signed out, or when OpenRouter is away, the page understands what is wrong", async () => {
    const told = async (response: Response) => {
      const body = await response.json();
      expect(body.error).toEqual({ code: response.status, message: body.message });
      return { statusCode: response.status, responseBody: JSON.stringify(body), body };
    };
    const without = await told(await send("chat/completions", { json: {} }, "b"));
    expect(without).toMatchObject({ statusCode: 401, body: { code: "no-key" } });
    expect(settingsFor(without, "x/y")).toBe("key");
    expect(await told(await send("chat/completions", { json: {} }, null))).toMatchObject({ statusCode: 401, body: { code: "signed-out" } });
    expect(openRouter.asked).toEqual([]);
    server.env.openrouter = "http://127.0.0.1:9";
    const away = await told(await send("chat/completions"));
    expect(away).toMatchObject({ statusCode: 502, body: { code: "failed" } });
    expect(explainError(away, "x/y")).toContain("OpenRouter can't be reached");
  });

  test("nothing but the four addresses is passed on", async () => {
    for (const path of ["", "models", "key", "keys", "credits", "auth/keys", "chat/completions/", "chat/completions/../../key", "chat//completions", "chat%2Fcompletions", "Chat/Completions", "generation?id=1", "..%2f..%2fadmin"]) expect([path, (await send(path)).status]).toEqual([path, 404]);
    expect(openRouter.asked).toEqual([]);
    expect((await send("chat/completions?models=x")).status).toBe(200);
    expect(openRouter.asked[0].url).toBe("/api/v1/chat/completions");
    expect((await send("chat/completions", { json: {}, headers: { origin: "https://evil.example.com" } })).status).toBe(403);
  });
});

describe("lists of models", () => {
  test("come as they are, without signing in, and are asked for once", async () => {
    answer = (_, response) => void response.writeHead(200, { "content-type": "application/json" }).end('{"data":[{"id":"x/y"}]}');
    const responses = await Promise.all([1, 2, 3].map(() => list.GET(ask(null, "GET", "/api/models"))));
    for (const response of responses) expect([response.status, await response.text()]).toEqual([200, '{"data":[{"id":"x/y"}]}']);
    await list.GET(ask("a", "GET", "/api/models"));
    expect(openRouter.asked.map((a) => a.url)).toEqual(["/api/v1/models?sort=top-weekly&supported_parameters=tools"]);
    expect(openRouter.asked[0].headers).not.toHaveProperty("authorization");
    expect(openRouter.asked[0].headers).not.toHaveProperty("cookie");
    expect((await list.GET(ask(null, "GET", "/api/models"))).headers.get("cache-control")).toMatch(/^public, max-age=0, s-maxage=3[56]\d\d$/);
  });

  test("the list is kept for an hour and a model for 5 minutes, and an old one is better than none", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const both = async () => [(await list.GET(ask(null, "GET", "/api/models"))).status, (await one.GET(ask(null, "GET", "/api/models/x/y:free"))).status];
    expect(await both()).toEqual([200, 200]);
    vi.setSystemTime(Date.now() + 4 * 60_000);
    await both();
    expect(openRouter.asked).toHaveLength(2);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    await both();
    expect(openRouter.asked.slice(2).map((a) => a.url)).toEqual(["/api/v1/models/x/y:free/endpoints"]);
    vi.setSystemTime(Date.now() + 3_600_000);
    answer = (_, response) => void response.writeHead(500).end();
    expect(await both()).toEqual([200, 200]);
    vi.useRealTimers();
  });

  test("an id can't lead anywhere else, and one that isn't known is a 404", async () => {
    const get = async (id: string) => (await one.GET(new Request(`${SITE}/api/models/${id}`))).status;
    for (const id of ["x", "x/y/z", "x/y%2Fkey", "x/%2e%2e", "../key", "x/y?z", "x/y%00", "x/y%0d%0aHost:evil", "x//y", `x/${"y".repeat(300)}`, "x/%E0%A4%A"].filter((id) => id !== "x/y?z")) expect([id, await get(id)]).toEqual([id, 404]);
    expect(openRouter.asked).toEqual([]);
    expect(await get("anthropic/claude-x:free")).toBe(200);
    expect(await get("anthropic/claude-x%3Afree")).toBe(200);
    answer = (_, response) => void response.writeHead(404).end("<html>");
    const unknown = await one.GET(ask(null, "GET", "/api/models/no/such"));
    expect([unknown.status, (await unknown.json()).error.code]).toEqual([404, 404]);
  });

  test("strangers can't make the server ask OpenRouter without end, and those who were here before still get the list", async () => {
    await list.GET(ask(null, "GET", "/api/models"));
    const statuses = await Promise.all(Array.from({ length: 200 }, async (_, i) => (await one.GET(ask(null, "GET", `/api/models/x/y${i}`))).status));
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(50);
    expect(openRouter.asked.length).toBeLessThanOrEqual(120);
    expect((await list.GET(ask(null, "GET", "/api/models"))).status).toBe(200);
  });

  test("strangers who ask for made-up models can't keep the list from anybody", async () => {
    const statuses = await Promise.all(Array.from({ length: 200 }, async (_, i) => (await one.GET(ask(null, "GET", `/api/models/x/z${i}`))).status));
    expect(statuses).toContain(429);
    expect((await list.GET(ask(null, "GET", "/api/models"))).status).toBe(200);
  });
});

describe("Connect OpenRouter", () => {
  const NEW = "sk-or-v1-connected-0123456789-wxyz";
  const go = (who: string | null, headers = {}) => start.GET(ask(who, "GET", "/api/connect/openrouter", { headers }));
  const back = (who: string | null, query: string, cookie: string) => callback.GET(ask(who, "GET", `/api/connect/openrouter/callback${query}`, { headers: { cookie: `${who ? `who=${who}; ` : ""}${cookie}`, "sec-fetch-site": "cross-site" } }));

  let exchanges: { code: string; code_verifier: string; code_challenge_method: string }[];
  beforeEach(() => {
    exchanges = [];
    answer = (asked, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      if (asked.url === "/api/v1/auth/keys") exchanges.push(JSON.parse(asked.body));
      response.end(JSON.stringify(asked.url === "/api/v1/auth/keys" ? { key: NEW, user_id: "marked" } : { data: { limit_remaining: 10, expires_at: "2099-01-01T00:00:00Z" } }));
    };
  });

  async function begin(who = "a") {
    const response = await go(who);
    const url = new URL(response.headers.get("location")!);
    const [cookie] = response.headers.getSetCookie();
    return { response, url, cookie, value: cookie.split(";")[0], state: url.searchParams.get("state")! };
  }

  test("goes to OpenRouter with a limit and an end, and comes back with a key that nobody sees", async () => {
    const { response, url, cookie, value, state } = await begin();
    expect(response.status).toBe(302);
    expect(url.origin + url.pathname).toBe(`${openRouter.url}/auth`);
    const asked = Object.fromEntries(url.searchParams);
    expect(asked).toMatchObject({ callback_url: `${SITE}/api/connect/openrouter/callback`, code_challenge_method: "S256", key_label: "askvault", limit: "10", expiration: "90-days" });
    expect(cookie).toMatch(/^__Secure-askvault\.connect=[\w-]+; Path=\/api\/connect\/openrouter\/callback; Max-Age=600; HttpOnly; SameSite=Lax; Secure$/);
    expect(Buffer.from(value, "base64url").toString("latin1")).not.toContain(state);

    const done = await back("a", `?code=abc-123&state=${state}`, value);
    expect([done.status, done.headers.get("location")]).toEqual([302, `${SITE}/?connected=1`]);
    expect(done.headers.get("set-cookie")).toMatch(/connect=; .*Max-Age=0/);
    expect(exchanges).toHaveLength(1);
    expect(exchanges[0]).toMatchObject({ code: "abc-123", code_challenge_method: "S256" });
    expect(createHash("sha256").update(exchanges[0].code_verifier).digest("base64url")).toBe(asked.code_challenge);
    expect((await server.accounts.keeper("a")).key).toEqual({ value: NEW, connected: true, expiresAt: Date.parse("2099-01-01") });
    expect((await (await key.GET(ask("a", "GET", "/api/me/key"))).json()).ok).toBe(true);
  });

  test("without a word about its end, a new key is taken to last 90 days", async () => {
    const { value, state } = await begin();
    const usual = answer;
    answer = (asked, response) => (asked.url === "/api/v1/key" ? void response.writeHead(500).end() : usual(asked, response));
    await back("a", `?code=c&state=${state}`, value);
    const { expiresAt } = (await server.accounts.keeper("a")).key!;
    expect(Math.abs(expiresAt! - Date.now() - 90 * 86_400_000)).toBeLessThan(10_000);
  });

  test("nobody can slip their own key to somebody else, or take a code that isn't theirs", async () => {
    const [a, b] = [await begin("a"), await begin("b")];
    const wrong: [string, string | null, string, string][] = [
      ["no cookie", "a", `?code=c&state=${a.state}`, ""],
      ["the cookie of another person", "a", `?code=c&state=${b.state}`, b.value],
      ["the state of another person", "a", `?code=c&state=${b.state}`, a.value],
      ["no state", "a", "?code=c", a.value],
      ["no code", "a", `?state=${a.state}`, a.value],
      ["an odd code", "a", `?code=${encodeURIComponent('c"}\r\n')}&state=${a.state}`, a.value],
      ["they said no", "a", "?error=access_denied", a.value],
      ["signed out", null, `?code=c&state=${a.state}`, a.value],
      ["a cookie that was changed", "a", `?code=c&state=${a.state}`, `${a.value.slice(0, -4)}AAAA`],
    ];
    for (const [what, who, query, cookie] of wrong) expect([what, (await back(who, query, cookie)).headers.get("location")]).toEqual([what, `${SITE}/?problem=connect`]);
    expect(exchanges).toEqual([]);
    expect((await server.accounts.keeper("a")).key?.value).toBe(KEY);
  });

  test("after ten minutes it is too late, and a refused code changes nothing", async () => {
    const { value, state } = await begin();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 601_000 });
    expect((await back("a", `?code=c&state=${state}`, value)).headers.get("location")).toBe(`${SITE}/?problem=connect`);
    vi.useRealTimers();
    expect(exchanges).toEqual([]);
    answer = (_, response) => void response.writeHead(403).end("{}");
    expect((await back("a", `?code=c&state=${state}`, value)).headers.get("location")).toBe(`${SITE}/?problem=connect`);
    expect((await server.accounts.keeper("a")).key?.value).toBe(KEY);
  });

  test("can't be started from another site, or signed out", async () => {
    expect((await go("a", { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await go(null)).headers.get("location")).toBe(`${SITE}/?problem=connect`);
  });
});
