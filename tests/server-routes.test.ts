/** Every route of the server, as the page uses it and as somebody who means harm might. */
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import * as rest from "@/app/api/[...rest]/route";
import * as items from "@/app/api/items/route";
import * as read from "@/app/api/items/read/route";
import * as check from "@/app/api/me/database/check/route";
import * as database from "@/app/api/me/database/route";
import * as key from "@/app/api/me/key/route";
import * as me from "@/app/api/me/route";
import * as sessions from "@/app/api/me/sessions/route";
import * as usage from "@/app/api/usage/route";
import * as vectors from "@/app/api/vectors/route";
import { LARGEST_BODY, PACKED, PAGE, type Item, type ItemList, type ItemSave, type Me } from "@/lib/api";
import { dayOf } from "@/lib/server/accounts";
import { DatabaseTrouble } from "@/lib/server/database-trouble";
import { setServer } from "@/lib/server/request";
import { ask, databaseAt, fakeServer, sqliteFile, standIn, tempFolder, testEnv, type Asked } from "./server-fakes";

const folders: { path: string; remove: () => void }[] = [];
const openRouter = await standIn((asked, response) => {
  const good = asked.headers.authorization === "Bearer sk-or-v1-good-0123456789-last";
  response.writeHead(good ? 200 : 401, { "content-type": "application/json" });
  response.end(good ? JSON.stringify({ data: { limit_remaining: 7.5 } }) : "{}");
});
let server: ReturnType<typeof fakeServer>;
beforeEach(() => {
  const folder = tempFolder();
  folders.push(folder);
  server = fakeServer(folder.path, { a: {}, b: {}, work: { hd: "school.example.com" }, fresh: { since: Date.now() - 60_000 }, owner: { email: "Owner@Example.com" }, faker: { email: "owner@example.com", verified: false } }, testEnv({ openrouter: openRouter.url }));
  setServer(server);
});
afterAll(() => {
  setServer(null);
  openRouter.stop();
  folders.forEach((f) => f.remove());
});

const connect = async (who: string, name = who) => database.PUT(ask(who, "PUT", "/api/me/database", { json: { address: databaseAt(name) } }));
const save = (who: string, more: Partial<ItemSave> = {}, headers = {}) =>
  items.PUT(ask(who, "PUT", "/api/items", { json: { kind: "chat", id: "one", base: 0, token: "t1", data: { title: "Tidewheel" }, ...more }, headers }));
const linesOf = async (response: Response) => (await response.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line));
const problem = async (response: Response) => ({ status: response.status, code: (await response.json()).code });

describe("who is there", () => {
  test("nobody, somebody, and somebody with a work account", async () => {
    const nobody: Me = await (await me.GET(ask(null, "GET", "/api/me"))).json();
    expect(nobody).toEqual({ missing: [], open: true, person: null, database: null, key: null, offers: ["postgresql", "mysql", "sqlite"], owner: false });
    const a: Me = await (await me.GET(ask("a", "GET", "/api/me"))).json();
    expect(a.person).toEqual({ id: "a", name: "Person a", email: "a@example.com", work: false });
    expect((await (await me.GET(ask("work", "GET", "/api/me"))).json()).person.work).toBe(true);
    const { signedInFor } = (await (await me.GET(ask("fresh", "GET", "/api/me"))).json()).person;
    expect(signedInFor).toBeGreaterThanOrEqual(60_000); // how long ago, so that the clock of the browser doesn't matter
    expect(signedInFor).toBeLessThan(70_000);
  });

  test("before the site is set up it says what is missing, and nothing else works", async () => {
    setServer(null);
    vi.stubEnv("GOOGLE_CLIENT_ID", "x");
    vi.stubEnv("MASTER_SECRET", "too short");
    const answer = await me.GET(ask("a", "GET", "/api/me"));
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ missing: ["ACCOUNTS_DATABASE_URL", "GOOGLE_CLIENT_SECRET", "MASTER_SECRET"], person: null, open: false });
    expect(await problem(await save("a"))).toEqual({ status: 503, code: "not-set-up" });
    vi.unstubAllEnvs();
  });

  test("the day of a visit is written once, and a failure of that is nobody's problem", async () => {
    const seen = vi.spyOn(server.accounts, "seen");
    await me.GET(ask("a", "GET", "/api/me"));
    await me.GET(ask("a", "GET", "/api/me"));
    expect(seen).toHaveBeenCalledTimes(1);
    expect(server.accounts.keepers.get("a")?.activeOn).toBe(dayOf(Date.now()));
    seen.mockRejectedValue(new Error("no"));
    expect((await me.GET(ask("b", "GET", "/api/me"))).status).toBe(200);
  });
});

describe("who may ask", () => {
  const all = [
    ["PUT items", () => items.PUT, "PUT"], ["POST read", () => read.POST, "POST"], ["PUT vectors", () => vectors.PUT, "PUT"], ["DELETE vectors", () => vectors.DELETE, "DELETE"],
    ["PUT database", () => database.PUT, "PUT"], ["DELETE database", () => database.DELETE, "DELETE"], ["POST check", () => check.POST, "POST"],
    ["PUT key", () => key.PUT, "PUT"], ["DELETE key", () => key.DELETE, "DELETE"], ["DELETE me", () => me.DELETE, "DELETE"], ["DELETE sessions", () => sessions.DELETE, "DELETE"],
  ] as const;

  test.each(all)("%s: no other page, and nobody without a session", async (_name, handler, method) => {
    const refused: Record<string, string>[] = [
      { origin: "https://evil.example.com" }, { origin: "null" }, { origin: "" }, { origin: "https://askvault.example.com.evil.com" }, { origin: "http://askvault.example.com" },
      { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "none" }, { "sec-fetch-site": "" },
    ];
    for (const headers of refused) expect(await problem(await handler()(ask("a", method, "/x", { json: {}, headers })))).toEqual({ status: 403, code: "refused" });
    expect(await problem(await handler()(ask(null, method, "/x", { json: {} })))).toEqual({ status: 401, code: "signed-out" });
    expect(await problem(await handler()(ask("stranger", method, "/x", { json: {} })))).toEqual({ status: 401, code: "signed-out" });
    expect(server.accounts.removed).toEqual([]);
  });

  test("reading needs a session as well, and other sites can't even ask", async () => {
    for (const [handler, path] of [[items.GET, "/api/items?kinds=chat"], [vectors.GET, "/api/vectors?model=m"], [key.GET, "/api/me/key"]] as const) {
      expect((await handler(ask(null, "GET", path))).status).toBe(401);
      expect((await handler(ask("a", "GET", path, { headers: { "sec-fetch-site": "cross-site" } }))).status).toBe(403);
    }
  });

  test("no answer may be kept by anyone in between", async () => {
    await connect("a");
    for (const response of [await me.GET(ask("a", "GET", "/api/me")), await save("a"), await save("a", { token: "t2" }), await items.GET(ask("a", "GET", "/api/items?kinds=chat")), await items.GET(ask(null, "GET", "/api/items?kinds=chat")), await vectors.GET(ask("a", "GET", "/api/vectors?model=m"))])
      expect(response.headers.get("cache-control")).toMatch(/^no-store/);
  });
});

describe("a database", () => {
  test("check says what is there and what would be added, and changes nothing", async () => {
    const checked = async (who: string, address: string) => (await check.POST(ask(who, "POST", "/api/me/database/check", { json: { address } }))).json();
    const first = await checked("a", databaseAt("new"));
    expect(first).toMatchObject({ ok: true, kind: "sqlite", host: "new.turso.io", holds: "nothing", certified: true });
    expect(first.statements).toEqual([expect.stringContaining("CREATE TABLE")]);
    expect(await checked("a", databaseAt("new"))).toEqual(first);
    await connect("a", "new");
    expect(await checked("a", databaseAt("new"))).toMatchObject({ holds: "yours", statements: [] });
    expect(await checked("b", databaseAt("new"))).toMatchObject({ holds: "other" });
    for (const address of ["nonsense hidden-word", "postgresql://u:hidden-word@localhost/d", "postgresql://u:hidden-word@10.0.0.1/d", "mysql://u:hidden-word@169.254.169.254/d", "mongodb+srv://u:hidden-word@x.example.com/d", "sqlserver://db.example.com:1433;database=d;user=u;password=hidden-word"]) {
      const answer = await checked("b", address);
      expect(answer).toEqual({ ok: false, message: expect.stringMatching(/^([A-Z]|askvault)[^\n]{20,200}\.$/) });
      expect(JSON.stringify(answer)).not.toContain("hidden-word");
    }
  });

  test("connecting makes the table, and only the kind and the host come back", async () => {
    const answer = await connect("a");
    expect(answer.status).toBe(200);
    const text = await answer.text();
    expect(JSON.parse(text).database).toEqual({ kind: "sqlite", host: "a.turso.io" });
    expect(text).not.toContain("token-of-a");
    expect((await save("a")).status).toBe(200);
    expect((await (await database.DELETE(ask("a", "DELETE", "/api/me/database"))).json()).database).toBeNull();
    expect(await problem(await save("a"))).toEqual({ status: 412, code: "no-database" });
    await connect("a");
    expect(await linesOf(await items.GET(ask("a", "GET", "/api/items?kinds=chat")))).toHaveLength(2); // it was only let go of
  });

  test("the data of another account is erased only on purpose", async () => {
    await connect("a", "shared");
    await save("a");
    expect(await problem(await connect("b", "shared"))).toEqual({ status: 400, code: "refused" });
    expect((await linesOf(await items.GET(ask("a", "GET", "/api/items?kinds=chat"))))[1].data).toEqual({ title: "Tidewheel" });
    const erased = await database.PUT(ask("b", "PUT", "/api/me/database", { json: { address: databaseAt("shared"), erase: true } }));
    expect(erased.status).toBe(200);
    expect((await linesOf(await items.GET(ask("b", "GET", "/api/items?kinds=chat"))))[0].versions).toEqual([]);
  });

  test("ten addresses an hour", async () => {
    const wish = () => check.POST(ask("a", "POST", "/api/me/database/check", { json: { address: "nonsense" } }));
    for (let i = 0; i < 10; i++) expect((await wish()).status).toBe(200);
    expect(await problem(await wish())).toEqual({ status: 429, code: "too-often" });
    expect(await problem(await connect("a"))).toEqual({ status: 429, code: "too-often" });
    expect((await connect("b")).status).toBe(200);
  });

  test("moving copies everything, and says how far it is", async () => {
    await connect("a", "old");
    for (let i = 0; i < 5; i++) await save("a", { id: `chat-${i}`, token: `t${i}`, data: { i } });
    await vectors.PUT(ask("a", "PUT", "/api/vectors?model=m&pack=p", { body: randomBytes(1000) }));
    const move = (name: string) => database.PUT(ask("a", "PUT", "/api/me/database", { json: { address: databaseAt(name), move: true } }));
    const answer = await linesOf(await move("new"));
    expect(answer[0]).toEqual({ done: 0, total: 6 });
    expect(answer.at(-2)).toEqual({ done: 6, total: 6 });
    expect(answer.at(-1).me.database).toEqual({ kind: "sqlite", host: "new.turso.io" });
    expect(await linesOf(await items.GET(ask("a", "GET", "/api/items?kinds=chat")))).toHaveLength(6);
  });

  test("a move never replaces the lock of another memory", async () => {
    const lock = (id: string, salt = "s") => JSON.stringify({ v: 1, id, salt, rounds: 600000, iv: "i", key: "k" });
    const saveLock = (data: string, base = 0) => save("a", { kind: "lock", id: "key", base, token: `${data.length}-${base}-${Math.random().toString(36).slice(2)}`, data });
    const move = async (name: string) => linesOf(await database.PUT(ask("a", "PUT", "/api/me/database", { json: { address: databaseAt(name), move: true } })));
    await connect("a", "first");
    await saveLock(lock("one"));
    await connect("a", "second");
    await saveLock(lock("two"));
    expect(await move("first")).toEqual([{ code: "refused", message: expect.stringContaining("another passphrase") }]);
    expect(server.accounts.keepers.get("a")?.database?.host).toBe("second.turso.io");
    // the same lock with a newer passphrase is fine
    expect((await move("third")).at(-1).me.database.host).toBe("third.turso.io");
    await saveLock(lock("two", "newer"), 1);
    expect((await move("second")).at(-1).me.database.host).toBe("second.turso.io");
  });

  test("when moving fails, everything stays with the old one", async () => {
    await connect("a", "old");
    await save("a");
    const { storeOf } = server;
    server.storeOf = async (keeper) => {
      const store = await storeOf(keeper);
      return keeper.database?.address.includes("old") ? { ...store, copyTo: () => Promise.reject(new DatabaseTrouble("full")) } : store;
    };
    const answer = await linesOf(await database.PUT(ask("a", "PUT", "/api/me/database", { json: { address: databaseAt("new"), move: true } })));
    expect(answer).toEqual([{ problem: { code: "database", message: expect.stringMatching(/full/) } }]);
    expect(server.accounts.keepers.get("a")?.database?.host).toBe("old.turso.io");
  });

  test("when the page goes while moving, everything stays with the old one", async () => {
    await connect("a", "old");
    for (let i = 0; i < 150; i++) await save("a", { id: `chat-${i}`, token: `t${i}`, data: { i } });
    const response = await database.PUT(ask("a", "PUT", "/api/me/database", { json: { address: databaseAt("new"), move: true } }));
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(server.accounts.keepers.get("a")?.database?.host).toBe("old.turso.io");
  });

  test("one that lets nobody in any more can be replaced, without being opened", async () => {
    await connect("a", "old");
    const { storeOf } = server;
    server.storeOf = async (keeper) => {
      if (keeper.database?.address.includes("old")) throw new DatabaseTrouble("login");
      return storeOf(keeper);
    };
    const list = () => items.GET(ask("a", "GET", "/api/items?kinds=chat"));
    expect(await problem(await list())).toEqual({ status: 503, code: "database" });
    expect((await me.GET(ask("a", "GET", "/api/me"))).status).toBe(200);
    expect((await connect("a", "new")).status).toBe(200);
    expect((await list()).status).toBe(200);
  });

  test("a table that is missing is made again by connecting the same one, and that is what people are told", async () => {
    await connect("a");
    await sqliteFile(`${folders.at(-1)!.path}/a.turso.io.db`).$executeRawUnsafe('DROP TABLE "askvault_store"');
    const answer = await items.GET(ask("a", "GET", "/api/items?kinds=chat"));
    expect(answer.status).toBe(503);
    expect((await answer.json()).message).toBe("askvault's table is missing in your database. Connect the database again.");
    expect((await connect("a")).status).toBe(200);
    expect((await items.GET(ask("a", "GET", "/api/items?kinds=chat"))).status).toBe(200);
  });
});

describe("items", () => {
  beforeEach(async () => void (await connect("a")));

  test("saving, building on a version, a clash, and the same save twice", async () => {
    const first = await (await save("a")).json();
    expect(first).toEqual({ kind: "chat", id: "one", version: 1, at: expect.any(Number) });
    expect(await (await save("a")).json()).toEqual(first);
    const clash = await save("a", { token: "t2", data: { title: "Other" } });
    expect(clash.status).toBe(409);
    expect(await clash.json()).toEqual({ now: { ...first, data: { title: "Tidewheel" } } });
    expect(clash.headers.get("content-length")).toBeNull(); // it comes bit by bit, or Vercel would refuse a large one
    const none = await save("a", { id: "two", base: 3 });
    expect([none.status, await none.json()]).toEqual([409, { now: null }]);
    expect(await (await save("a", { base: 1, token: "t3", data: null })).json()).toMatchObject({ version: 2, gone: true });
    expect(await (await save("a", { base: 1, token: "t4" })).json()).toEqual({ now: { kind: "chat", id: "one", version: 2, at: expect.any(Number), gone: true, data: null } });
  });

  test("the list comes first, then what isn't gone, the last saved first", async () => {
    await save("a", { id: "one", data: "1" });
    await save("a", { id: "two", data: ["line\nbreak \u2028 ü 🙂"] });
    await save("a", { kind: "setting", id: "all", data: { x: 1 } });
    await save("a", { id: "three", data: 0 });
    await save("a", { id: "three", base: 1, token: "x", data: null });
    const [list, ...found] = (await linesOf(await items.GET(ask("a", "GET", "/api/items?kinds=chat,setting,chat")))) as [ItemList, ...Item[]];
    expect(list.versions).toHaveLength(4);
    expect(list.versions.find((v) => v.id === "three")).toMatchObject({ gone: true, version: 2 });
    expect(Math.abs(list.now - Date.now())).toBeLessThan(5000);
    expect(found.map((i) => i.data)).toHaveLength(3);
    expect(found.find((i) => i.id === "two")).toMatchObject({ kind: "chat", data: ["line\nbreak \u2028 ü 🙂"] });
    expect(found.map((i) => i.at)).toEqual(found.map((i) => i.at).sort((x, y) => y - x));
    const only = await (await items.GET(ask("a", "GET", "/api/items?kinds=chat&only=versions"))).json();
    expect(only.versions.map((v: Item) => v.id).sort()).toEqual(["one", "three", "two"]);
    expect(JSON.stringify(only)).not.toContain("data");
  });

  test("an item that is deleted while the list is on its way is sent all the same", async () => {
    await save("a", { id: "one" });
    await save("a", { id: "two" });
    const response = await items.GET(ask("a", "GET", "/api/items?kinds=chat"));
    await save("a", { id: "one", base: 1, token: "gone", data: null });
    const [list, ...found] = await linesOf(response);
    expect(found).toHaveLength(list.versions.length);
  });

  test("some by their ids", async () => {
    await save("a", { id: "one", data: 1 });
    await save("a", { kind: "report", id: "one", data: 2 });
    const wish = (list: unknown[]) => read.POST(ask("a", "POST", "/api/items/read", { json: { items: list } }));
    const found = (await linesOf(await wish([{ kind: "report", id: "one" }, { kind: "chat", id: "nothing" }, { kind: "report", id: "one" }]))) as Item[];
    expect(found).toEqual([{ kind: "report", id: "one", version: 1, at: expect.any(Number), data: 2 }]);
    expect(await linesOf(await wish([]))).toEqual([]);
    expect((await wish(Array(201).fill({ kind: "chat", id: "one" }))).status).toBe(400);
  });

  test("a packed body, one that is too large, and one that is far larger than it looks", async () => {
    const send = (body: Uint8Array, headers: Record<string, string> = { [PACKED]: "gzip" }) => items.PUT(ask("a", "PUT", "/api/items", { body: body as Uint8Array<ArrayBuffer>, headers }));
    const text = (data: string, id = "packed") => Buffer.from(JSON.stringify({ kind: "chat", id, base: 0, token: "t", data }));
    expect((await send(gzipSync(text("x".repeat(6_000_000))))).status).toBe(200);
    const [item] = (await linesOf(await read.POST(ask("a", "POST", "/api/items/read", { json: { items: [{ kind: "chat", id: "packed" }] } })))) as Item[];
    expect(item.data).toBe("x".repeat(6_000_000));
    for (const body of [gzipSync(text("x".repeat(80_000_000), "bomb")), Buffer.alloc(LARGEST_BODY + 1, 32)]) expect(await problem(await send(body, body.length > LARGEST_BODY ? {} : undefined))).toEqual({ status: 413, code: "too-large" });
    expect(await problem(await send(text("not packed")))).toEqual({ status: 400, code: "refused" });
    expect(await problem(await send(gzipSync(Buffer.from(`[${"[],".repeat(4_000_000)}0]`))))).toEqual({ status: 413, code: "too-large" });
    expect(await problem(await send(gzipSync(text("cut")).subarray(0, 30)))).toEqual({ status: 400, code: "refused" });
  });

  test("a body of unknown length is counted as it comes", async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({ pull: (controller) => void ((sent += 100_000), controller.enqueue(new Uint8Array(100_000).fill(32))) });
    const request = new Request("https://askvault.example.com/api/items", { method: "PUT", body: endless, duplex: "half", headers: { cookie: "who=a", origin: "https://askvault.example.com", "sec-fetch-site": "same-origin" } } as RequestInit);
    expect(await problem(await items.PUT(request))).toEqual({ status: 413, code: "too-large" });
    expect(sent).toBeLessThan(LARGEST_BODY + 1_000_000);
  });

  test("what was locked with a lock that is gone isn't saved, and nothing is asked of what isn't locked", async () => {
    await connect("a");
    const lock = (id: string, base: number) => save("a", { kind: "lock", id: "key", base, token: `lock-${id}`, data: JSON.stringify({ v: 1, id }) });
    expect(await problem(await save("a", { data: "locked", lock: "first" }))).toEqual({ status: 403, code: "other-lock" }); // there is none at all
    await lock("first", 0);
    expect((await save("a", { data: "locked", lock: "first" })).status).toBe(200);
    await lock("second", 1);
    expect(await problem(await save("a", { base: 1, token: "t2", data: "locked again", lock: "first" }))).toEqual({ status: 403, code: "other-lock" });
    expect((await linesOf(await items.GET(ask("a", "GET", "/api/items?kinds=chat"))))[1]).toMatchObject({ version: 1, data: "locked" });
    expect((await save("a", { base: 1, token: "t3", data: null })).status).toBe(200);
  });

  test("a page from before chats were locked gets none of them, is told why, and can still save what clashes with nothing", async () => {
    await connect("a");
    await save("a", { data: "locked" });
    await save("a", { kind: "setting", id: "all", token: "t2", data: { ready: true } });
    const old = { headers: { [PAGE]: "" } };
    for (const kind of ["chat", "report", "progress", "picture"]) {
      const answers = [await items.GET(ask("a", "GET", `/api/items?kinds=${kind}`, old)), await read.POST(ask("a", "POST", "/api/items/read", { ...old, json: { items: [{ kind, id: "one" }] } }))];
      for (const answer of answers) {
        expect(answer.status).toBe(400);
        expect((await answer.json()).message).toContain("load the page again");
      }
    }
    const clash = await save("a", { token: "t3" }, old.headers);
    expect(await problem(clash)).toEqual({ status: 400, code: "refused" });
    expect((await save("a", { id: "two", token: "t4" }, old.headers)).status).toBe(200);
    expect(await linesOf(await items.GET(ask("a", "GET", "/api/items?kinds=setting,vault", old)))).toHaveLength(2);
    expect((await items.GET(ask("a", "GET", "/api/items?kinds=chat&only=versions", old))).status).toBe(200);
  });

  test("odd ids, kinds, versions and tokens are refused, and a save without data deletes nothing", async () => {
    await save("a");
    const odd: Record<string, unknown>[] = [
      ...["a/b", "..", ".", "", "a b", "ä", "a\u0000", "x".repeat(81), 5, null].map((id) => ({ id })),
      ...["meta", "vectors", "Chat", "", "__proto__", null].map((kind) => ({ kind })),
      ...[-1, 1.5, "1", null, 1e10].map((base) => ({ base })),
      ...["", "x".repeat(41), "a b", 1].map((token) => ({ token })),
      { data: undefined, base: 1 },
    ];
    for (const more of odd) expect([more, (await save("a", more as Partial<ItemSave>)).status]).toEqual([more, 400]);
    for (const kinds of ["", "meta", "chat,meta", "chat,,", "vectors"]) expect((await items.GET(ask("a", "GET", `/api/items?kinds=${kinds}`))).status).toBe(400);
    expect((await items.GET(ask("a", "GET", "/api/items"))).status).toBe(400);
    for (const body of ["", "{", "null", "[]", "5", '{"kind":"chat"}']) expect((await items.PUT(ask("a", "PUT", "/api/items", { body }))).status).toBe(400);
    const deep = `{"kind":"chat","id":"deep","base":0,"token":"t","data":${"[".repeat(100_000)}${"]".repeat(100_000)}}`;
    expect(await problem(await items.PUT(ask("a", "PUT", "/api/items", { body: deep })))).toEqual({ status: 400, code: "refused" });
    expect((await linesOf(await items.GET(ask("a", "GET", "/api/items?kinds=chat"))))[0].versions).toHaveLength(1);
  });

  test("a database that is away gives our own sentence before anything is sent", async () => {
    const storeOf = server.storeOf;
    server.storeOf = async (keeper) => ({ ...(await storeOf(keeper)), versions: () => Promise.reject(new DatabaseTrouble("away")), each: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new DatabaseTrouble("away")) }) }) });
    for (const response of [await items.GET(ask("a", "GET", "/api/items?kinds=chat")), await vectors.GET(ask("a", "GET", "/api/vectors?model=m")), await read.POST(ask("a", "POST", "/api/items/read", { json: { items: [{ kind: "chat", id: "x" }] } }))]) expect(await problem(response)).toEqual({ status: 503, code: "database" });
  });

  test("an unknown error says nothing about itself, neither to the page nor in the log", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    server.storeOf = () => Promise.reject(new TypeError("postgresql://u:hidden-word@db.example.com"));
    const answer = await save("a");
    expect(answer.status).toBe(500);
    expect(await answer.text()).not.toMatch(/hidden|example/);
    expect(said.mock.calls).toEqual([["askvault: PUT /api/items failed (TypeError)"]]);
    said.mockRestore();
  });
});

describe("embeddings", () => {
  beforeEach(async () => void (await connect("a")));
  const url = (model: string, pack?: string) => `/api/vectors?model=${encodeURIComponent(model)}${pack === undefined ? "" : `&pack=${encodeURIComponent(pack)}`}`;
  const put = (pack: string, body: BodyInit, model = "openai/text-embedding-3-small") => vectors.PUT(ask("a", "PUT", url(model, pack), { body }));

  async function packsOf(model = "openai/text-embedding-3-small") {
    const bytes = Buffer.from(await (await vectors.GET(ask("a", "GET", url(model)))).arrayBuffer());
    const packs: Record<string, Buffer> = {};
    for (let at = 0; at < bytes.length; ) {
      const [length, name] = [bytes.readUInt32BE(at), bytes.readUInt8(at + 4)];
      packs[bytes.toString("utf8", at + 5, at + 5 + name)] = bytes.subarray(at + 5 + name, at + 5 + name + length);
      at += 5 + name + length;
    }
    return packs;
  }

  test("packs come back as they were, by model, and never change", async () => {
    const [one, two] = [randomBytes(3_400_000), randomBytes(10)];
    expect((await put("p-1", one)).status).toBe(204);
    await put("p-2", two);
    await put("p-2", randomBytes(10));
    await put("p-1", "other", "other/model");
    const packs = await packsOf();
    expect(Object.keys(packs).sort()).toEqual(["p-1", "p-2"]);
    expect(packs["p-1"].equals(one) && packs["p-2"].equals(two)).toBe(true);
    expect(await packsOf("nothing/here")).toEqual({});
  });

  test("some or all of a model go, and never because of a mistake", async () => {
    for (const pack of ["p1", "p2", "p3"]) await put(pack, pack);
    const remove = (body?: string) => vectors.DELETE(ask("a", "DELETE", url("openai/text-embedding-3-small"), { body }));
    expect((await remove('{"packs":["p1"]}')).status).toBe(204);
    expect((await remove('{"packs":[]}')).status).toBe(204);
    for (const wrong of ['{"pack":["p2"]}', '{"packs":null}', '{"packs":"p2"}', "{", '{"packs":["../p2"]}']) expect((await remove(wrong)).status).toBe(400);
    expect(Object.keys(await packsOf()).sort()).toEqual(["p2", "p3"]);
    expect((await remove()).status).toBe(204);
    expect(await packsOf()).toEqual({});
  });

  test("too large, empty, or with an odd name", async () => {
    expect((await put("p", Buffer.alloc(3_500_001))).status).toBe(413);
    expect((await vectors.PUT(ask("a", "PUT", url("m", "p"), { body: gzipSync(Buffer.alloc(3_500_001)), headers: { [PACKED]: "gzip" } }))).status).toBe(413);
    expect((await put("p", "")).status).toBe(400);
    for (const pack of ["", "a/b", "..", "x".repeat(81)]) expect((await put(pack, "x")).status).toBe(400);
    for (const model of ["", "a b", "x".repeat(201)]) expect((await put("p", "x", model)).status).toBe(400);
  });
});

describe("the key", () => {
  const put = (who: string, value: string) => key.PUT(ask(who, "PUT", "/api/me/key", { json: { key: value } }));

  test("is checked, saved, and never comes back", async () => {
    expect(await problem(await key.GET(ask("a", "GET", "/api/me/key")))).toEqual({ status: 412, code: "no-key" });
    const answer = await put("a", "  sk-or-v1-good-0123456789-last\n");
    const text = await answer.text();
    expect(JSON.parse(text).key).toEqual({ last4: "last", connected: false, expiresAt: null });
    expect(text).not.toContain("0123456789");
    expect(await (await key.GET(ask("a", "GET", "/api/me/key"))).json()).toEqual({ ok: true, rejected: false, summary: "The key works. $7.50 left on its limit." });
    expect((await (await key.DELETE(ask("a", "DELETE", "/api/me/key"))).json()).key).toBeNull();
  });

  test("a wrong one isn't saved, and nobody can try many", async () => {
    expect(await problem(await put("a", "sk-or-v1-wrong-0123456789"))).toEqual({ status: 400, code: "refused" });
    for (const odd of ["", "short", "sk-or-v1-with a space 0123456789", "sk-or-v1-0123456789\r\nX-Evil: 1", "ä".repeat(40)]) expect((await put("a", odd)).status).toBe(400);
    expect(server.accounts.keepers.get("a")?.key).toBeNull();
    for (let i = 0; i < 9; i++) await put("a", "sk-or-v1-wrong-0123456789");
    expect(await problem(await put("a", "sk-or-v1-good-0123456789-last"))).toEqual({ status: 429, code: "too-often" });
  });
});

describe("leaving", () => {
  test("signing out everywhere", async () => {
    const answer = await sessions.DELETE(ask("a", "DELETE", "/api/me/sessions"));
    expect(server.accounts.signedOut).toEqual(["a"]);
    expect((await answer.json()).person).toBeNull();
    expect(answer.headers.getSetCookie()[0]).toMatch(/^__Host-askvault\.session_token=; Path=\/; Max-Age=0; SameSite=Lax; Secure; HttpOnly$/);
  });

  test("the account goes, and the database is emptied only when that was asked for", async () => {
    await connect("a");
    await save("a");
    const store = await server.storeOf(await server.accounts.keeper("a"));
    const end = (who: string, json: unknown) => me.DELETE(ask(who, "DELETE", "/api/me", { json }));
    expect((await end("a", {})).status).toBe(400);
    expect((await end("a", { empty: false })).status).toBe(200);
    expect(await store.versions(["chat"])).toHaveLength(1);
    expect(server.accounts.removed).toEqual(["a"]);

    await connect("b");
    const other = await server.storeOf(await server.accounts.keeper("b"));
    expect((await end("b", { empty: true })).status).toBe(200);
    expect(await other.holds()).toBe("nothing");
  });

  test("a database that now belongs to somebody else isn't emptied", async () => {
    await connect("a", "shared");
    await database.PUT(ask("b", "PUT", "/api/me/database", { json: { address: databaseAt("shared"), erase: true } }));
    await save("b");
    expect((await me.DELETE(ask("a", "DELETE", "/api/me", { json: { empty: true } }))).status).toBe(200);
    expect((await linesOf(await items.GET(ask("b", "GET", "/api/items?kinds=chat"))))[0].versions).toHaveLength(1);
  });

  test("when emptying fails, the account stays", async () => {
    await connect("a");
    const storeOf = server.storeOf;
    server.storeOf = async (keeper) => ({ ...(await storeOf(keeper)), wipe: () => Promise.reject(new DatabaseTrouble("away")) });
    expect(await problem(await me.DELETE(ask("a", "DELETE", "/api/me", { json: { empty: true } })))).toEqual({ status: 503, code: "database" });
    expect(server.accounts.removed).toEqual([]);
  });
});

describe("how many people there are", () => {
  const nothing = async () => {
    const response = await rest.GET(ask("a", "GET", "/api/nothing-of-the-kind"));
    return [response.status, await response.text(), JSON.stringify([...response.headers])];
  };
  const asked = async (who: string | null, headers = {}) => {
    const response = await usage.GET(ask(who, "GET", "/api/usage?email=owner@example.com", { headers }));
    return [response.status, await response.text(), JSON.stringify([...response.headers])];
  };

  test("only the owner sees it, and for everyone else the address doesn't exist", async () => {
    server.env = { ...server.env, owner: "owner@example.com" };
    const [status, text] = await asked("owner");
    expect(status).toBe(200);
    const counts = JSON.parse(text as string);
    expect(Object.keys(counts)).toEqual(["people", "joined", "active"]);
    expect(counts.joined).toHaveLength(30);
    expect((await (await me.GET(ask("owner", "GET", "/api/me"))).json()).owner).toBe(true);
    for (const who of ["a", "faker", null]) {
      expect(await asked(who)).toEqual(await nothing());
      expect((await (await me.GET(ask(who, "GET", "/api/me"))).json()).owner).toBe(false);
    }
    expect((await nothing())[0]).toBe(404);
  });

  test("nobody sees it when no owner is named", async () => {
    expect(await asked("owner")).toEqual(await nothing());
  });
});

test("what was sent to OpenRouter came only from the key routes", () => {
  expect(new Set(openRouter.asked.map((a: Asked) => `${a.method} ${a.url}`))).toEqual(new Set(["GET /api/v1/key"]));
});
