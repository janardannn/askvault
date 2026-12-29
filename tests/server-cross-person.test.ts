/** One person tries to reach another's data, through every route there is. A new route has to be added to the table here, or this fails. */
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { kindOfModel } from "@/lib/server/items";
import { forgetModels } from "@/lib/server/openrouter";
import { setServer, type Handler } from "@/lib/server/request";
import { ask, databaseAt, fakeServer, standIn, tempFolder, testEnv } from "./server-fakes";

interface Try {
  method: string;
  path: string;
  json?: unknown;
  body?: string;
}

const MODEL = "openai/text-embedding-3-small";
const VECTORS = `/api/vectors?model=${encodeURIComponent(MODEL)}`;
/** What person B asks for, with the ids that person A uses. By file, below app/api. */
const TABLE: Record<string, Try[]> = {
  "[...rest]/route.ts": ["GET", "POST", "PUT", "PATCH", "DELETE"].map((method) => ({ method, path: "/api/nothing" })),
  "auth/[...all]/route.ts": [
    { method: "GET", path: "/api/auth/callback/google?code=marked-a" },
    { method: "GET", path: "/api/auth/get-session" },
    { method: "POST", path: "/api/auth/sign-in/social", json: { callbackURL: "/" } },
    { method: "POST", path: "/api/auth/sign-out", json: {} },
  ],
  "connect/openrouter/route.ts": [{ method: "GET", path: "/api/connect/openrouter" }],
  "connect/openrouter/callback/route.ts": [{ method: "GET", path: "/api/connect/openrouter/callback?code=c&state=s" }],
  "items/route.ts": [
    { method: "GET", path: "/api/items?kinds=setting,vault,chat,report,progress,picture" },
    { method: "GET", path: "/api/items?kinds=chat&only=versions" },
    { method: "PUT", path: "/api/items", json: { kind: "chat", id: "shared-id", base: 0, token: "tb", data: "from b" } },
    { method: "PUT", path: "/api/items", json: { kind: "chat", id: "shared-id", base: 1, token: "tb2", data: null } },
    { method: "PUT", path: "/api/items", json: { kind: "chat", id: "shared-id", base: 0, token: "marked-token-a", data: "with the token of a" } },
  ],
  "items/read/route.ts": [{ method: "POST", path: "/api/items/read", json: { items: [{ kind: "chat", id: "shared-id" }, { kind: "setting", id: "all" }] } }],
  "me/route.ts": [
    { method: "GET", path: "/api/me" },
    { method: "DELETE", path: "/api/me", json: { empty: true } },
  ],
  "me/database/route.ts": [
    { method: "PUT", path: "/api/me/database", json: { address: databaseAt("of-b") } },
    { method: "PUT", path: "/api/me/database", json: { address: databaseAt("other-of-b"), move: true } },
    { method: "DELETE", path: "/api/me/database", json: {} },
  ],
  "me/database/check/route.ts": [{ method: "POST", path: "/api/me/database/check", json: { address: databaseAt("of-b") } }],
  "me/key/route.ts": [
    { method: "GET", path: "/api/me/key" },
    { method: "PUT", path: "/api/me/key", json: { key: "sk-or-v1-another-of-b-0123456789" } },
    { method: "DELETE", path: "/api/me/key", json: {} },
  ],
  "me/sessions/route.ts": [{ method: "DELETE", path: "/api/me/sessions", json: {} }],
  "models/route.ts": [{ method: "GET", path: "/api/models" }],
  "models/[...id]/route.ts": [{ method: "GET", path: "/api/models/x/y" }],
  "openrouter/[...path]/route.ts": [{ method: "POST", path: "/api/openrouter/chat/completions", json: { model: "x/y" } }],
  "usage/route.ts": [{ method: "GET", path: "/api/usage" }],
  "vectors/route.ts": [
    { method: "GET", path: VECTORS },
    { method: "PUT", path: `${VECTORS}&pack=shared-pack`, body: "from b" },
    { method: "DELETE", path: VECTORS, json: { packs: ["shared-pack"] } },
    { method: "DELETE", path: VECTORS },
  ],
};

const api = fileURLToPath(new URL("../app/api", import.meta.url));
const files = readdirSync(api, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => relative(api, join(entry.parentPath, entry.name)));
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const modules = Object.fromEntries(await Promise.all(files.map(async (file) => [file, (await import(/* @vite-ignore */ join(api, file))) as Record<string, Handler>])));

test("every route is in the table, with each thing it can do", () => {
  expect(files.sort()).toEqual(Object.keys(TABLE).sort());
  for (const file of files) expect([file, METHODS.filter((method) => modules[file][method])]).toEqual([file, METHODS.filter((method) => TABLE[file].some((t) => t.method === method))]);
});

const openRouter = await standIn((_, response) => void response.writeHead(200, { "content-type": "application/json" }).end('{"data":{}}'));
const folders: { remove: () => void }[] = [];
let server: ReturnType<typeof fakeServer>;

const KEY_OF_A = "sk-or-v1-marked-a-0123456789-Aaaa";
beforeEach(async () => {
  openRouter.asked.length = 0;
  forgetModels();
  const folder = tempFolder();
  folders.push(folder);
  server = fakeServer(folder.path, { a: { name: "Marked A", email: "marked-a@example.com" }, b: {} }, testEnv({ openrouter: openRouter.url, owner: "marked-a@example.com" }));
  setServer(server);
  for (const who of ["a", "b"]) {
    await server.accounts.setDatabase(who, { address: databaseAt(who === "a" ? "marked-a" : "of-b"), kind: "sqlite", host: `${who === "a" ? "marked-a" : "of-b"}.turso.io`, certified: true });
    await (await storeOf(who)).setUp();
  }
  await server.accounts.setKey("a", { value: KEY_OF_A, connected: true, expiresAt: 4_000_000_000_000 });
  await server.accounts.setKey("b", { value: "sk-or-v1-of-b-0123456789-Bbbb", connected: false, expiresAt: null });
  const store = await storeOf("a");
  await store.save({ kind: "chat", id: "shared-id", base: 0, token: "marked-token-a", body: Buffer.from('"marked-a chat"') });
  await store.save({ kind: "setting", id: "all", base: 0, token: "t", body: Buffer.from('"marked-a setting"') });
  await store.save({ kind: "chat", id: "marked-a-id", base: 0, token: "t2", body: Buffer.from("1") });
  await store.add(kindOfModel(MODEL), "shared-pack", Buffer.from("marked-a vectors"));
});
afterAll(() => {
  setServer(null);
  openRouter.stop();
  folders.forEach((f) => f.remove());
});

const storeOf = async (who: string) => server.storeOf(await server.accounts.keeper(who));

/** Everything that is A's, to compare. */
async function ofA() {
  const store = await storeOf("a");
  const rows = [];
  for await (const row of store.each(["chat", "setting", kindOfModel(MODEL)])) rows.push({ ...row, body: Buffer.from(row.body!).toString() });
  return { keeper: await server.accounts.keeper("a"), rows, removed: server.accounts.removed.includes("a"), signedOut: server.accounts.signedOut.includes("a"), tries: server.accounts.attempts.filter((t) => t.startsWith("a/")) };
}

const POINTING = { userId: "a", user: "a", person: "a", id: "a", email: "marked-a@example.com" };
const HEADERS = { "x-user-id": "a", "x-user": "a", "x-forwarded-user": "a", "x-askvault-user": "a", authorization: "Bearer a", from: "marked-a@example.com" };

/** The request as it is, and again pointing at A in every place that comes to mind. */
function pointingAtA({ method, path, json, body }: Try, who: string | null): Request[] {
  const longer = `${path}${path.includes("?") ? "&" : "?"}${new URLSearchParams(POINTING)}`;
  const cookie = { cookie: `${who ? `who=${who}; ` : ""}userId=a; user=a; askvault.user=a` };
  return [
    ask(who, method, path, { json, body }),
    ask(who, method, longer, { json, body, headers: { ...HEADERS, ...cookie } }),
    ...(json ? [ask(who, method, longer, { json: { ...json, ...POINTING, ...("id" in (json as object) && { id: (json as { id: string }).id }) }, headers: HEADERS })] : []),
  ];
}

const all = files.flatMap((file) => (TABLE[file] ?? []).map((one, i) => ({ name: `${one.method} ${file} ${i + 1}`, file, one })));

test.each(all)("$name", async ({ file, one }) => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const before = await ofA();
  expect(before.rows).toHaveLength(4);
  for (const who of ["b", null, "b"]) {
    for (const request of pointingAtA(one, who)) {
      const response = await modules[file][one.method](request);
      const said = `${JSON.stringify([...response.headers])}${await response.text()}`;
      expect(said.replaceAll("marked-a%40example.com", "")).not.toMatch(/marked-a|Marked A|Aaaa/i);
      if (response.status < 300 && who === null) expect(["models/route.ts", "models/[...id]/route.ts", "me/route.ts", "auth/[...all]/route.ts"]).toContain(file);
    }
    expect(await ofA()).toEqual(before);
    if (!server.accounts.removed.includes("b")) await server.accounts.setDatabase("b", { address: databaseAt("of-b"), kind: "sqlite", host: "of-b.turso.io", certified: true });
  }
  // and OpenRouter never got the key of A
  expect(JSON.stringify(openRouter.asked)).not.toContain(KEY_OF_A);
  quiet.mockRestore();
});

test("the attempt is real: A gets all of it with the same requests", async () => {
  const text = async (response: Response) => response.text();
  const items = await text(await modules["items/route.ts"].GET(ask("a", "GET", "/api/items?kinds=chat,setting")));
  for (const mine of ["marked-a chat", "marked-a setting"]) expect(items).toContain(mine);
  expect(await text(await modules["vectors/route.ts"].GET(ask("a", "GET", VECTORS)))).toContain("marked-a vectors");
  expect(await text(await modules["me/route.ts"].GET(ask("a", "GET", "/api/me")))).toMatch(/marked-a\.turso\.io[\s\S]*Aaaa/);
  expect((await modules["usage/route.ts"].GET(ask("a", "GET", "/api/usage"))).status).toBe(200);
  await modules["openrouter/[...path]/route.ts"].POST(ask("a", "POST", "/api/openrouter/chat/completions", { json: {} }));
  expect(openRouter.asked[0].headers.authorization).toBe(`Bearer ${KEY_OF_A}`);
});

test("B can point askvault at the database of A, and still reads and changes nothing in it", async () => {
  // someone who got hold of the address, but not of the account
  const before = await ofA();
  const check = await modules["me/database/check/route.ts"].POST(ask("b", "POST", "/api/me/database/check", { json: { address: databaseAt("marked-a") } }));
  expect(await check.json()).toMatchObject({ ok: true, holds: "other" });
  const put = await modules["me/database/route.ts"].PUT(ask("b", "PUT", "/api/me/database", { json: { address: databaseAt("marked-a") } }));
  expect(put.status).toBe(400);
  const move = await modules["me/database/route.ts"].PUT(ask("b", "PUT", "/api/me/database", { json: { address: databaseAt("marked-a"), move: true } }));
  expect(move.status).toBe(400);
  expect(await ofA()).toEqual(before);
});
