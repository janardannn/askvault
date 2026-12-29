/** One browser has one session: a tab of person a stays open while person b signs in in another tab. With the real routes, and files as databases. */
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { PERSON } from "@/lib/api";
import * as items from "@/app/api/items/route";
import * as read from "@/app/api/items/read/route";
import * as database from "@/app/api/me/database/route";
import * as me from "@/app/api/me/route";
import { listChats, saveTurn } from "@/lib/chats";
import { Desk, setDesk } from "@/lib/desk";
import { askOpenRouter, forgetPersonForTests, remote } from "@/lib/remote";
import { excludedIn, getSettings, leaveOut, saveSettings } from "@/lib/settings";
import { setServer } from "@/lib/server/request";
import { ask, databaseAt, fakeServer, tempFolder } from "./server-fakes";

const folder = tempFolder();
let server: ReturnType<typeof fakeServer>;
/** The session cookie of this browser. */
let who: string | null = "a";

async function asBrowser(path: string, init: RequestInit = {}) {
  const method = init.method ?? "GET";
  const body = init.body instanceof Blob ? await init.body.arrayBuffer() : init.body;
  const request = ask(who, method, path, { body: body as BodyInit, headers: Object.fromEntries(new Headers(init.headers)) });
  if (path === "/api/me") return me.GET(request);
  if (path === "/api/items/read") return read.POST(request);
  if (path.startsWith("/api/items")) return method === "PUT" ? items.PUT(request) : items.GET(request);
  throw new Error(path);
}

beforeEach(async () => {
  server = fakeServer(folder.path, { a: {}, b: {} });
  setServer(server);
  vi.stubGlobal("fetch", asBrowser);
  for (const p of ["a", "b"]) await database.PUT(ask(p, "PUT", "/api/me/database", { json: { address: databaseAt(p) } }));
});
afterAll(() => {
  setServer(null);
  folder.remove();
});

/** A tab of its own, with whoever is signed in now. */
async function openTab() {
  forgetPersonForTests();
  await remote.me();
  const desk = new Desk(remote, { channel: null, wait: () => new Promise((r) => setTimeout(r, 5)) });
  await desk.open();
  await desk.loaded("chat");
  setDesk(desk);
  return desk;
}
const says = (id: string, text: string) => [{ id, role: "user" as const, parts: [{ type: "text" as const, text }] }];
const settled = (d: Desk) => vi.waitFor(() => expect(d.unsaved().count).toBe(0));
const chatsOf = async (person: string) => {
  const lines = (await (await items.GET(ask(person, "GET", "/api/items?kinds=chat"))).text()).trim().split("\n").slice(1);
  return lines.map((l) => JSON.parse(l).data.title);
};

test("nothing of person a is saved to person b, b's settings don't come in, and all goes on once a is back", async () => {
  who = "b";
  const b = await openTab();
  // more often than a, so that theirs would count as the newer ones
  for (let i = 0; i < 5; i++) {
    saveSettings({ allowTraining: i % 2 === 0, ready: true });
    await settled(b);
  }
  await saveTurn({ id: "chat-of-b", messages: says("m0", "B's own question"), model: "m", vaultLabel: "B" });
  await settled(b);
  await b.close();

  who = "a";
  const a = await openTab();
  leaveOut("vault-of-a", ["Health"]);
  await settled(a);
  who = null;
  await saveTurn({ id: "chat-of-a", messages: says("m1", "Very private question of A"), model: "m", vaultLabel: "A" });
  await vi.waitFor(() => expect(a.unsaved().code).toBe("signed-out"));

  who = "b"; // Google shows its list of accounts, and the wrong one is chosen
  a.retry();
  await vi.waitFor(() => expect(a.unsaved()).toMatchObject({ count: 1, code: "someone-else" }));
  await expect(a.refresh()).rejects.toMatchObject({ code: "someone-else" });
  expect(await chatsOf("b")).toEqual(["B's own question"]);
  expect((await listChats()).map((c) => c.title)).toEqual(["Very private question of A"]);
  expect(excludedIn(getSettings(), "vault-of-a")).toEqual(["Health"]);
  const asked = vi.fn(async () => new Response());
  vi.stubGlobal("fetch", asked);
  await askOpenRouter("/api/openrouter/chat/completions", { method: "POST", body: "{}" });
  expect(new Headers((asked.mock.calls as unknown as [string, RequestInit][])[0][1].headers).get(PERSON)).toBe("a");
  vi.stubGlobal("fetch", asBrowser);

  who = "a";
  a.retry();
  await settled(a);
  expect(await chatsOf("a")).toEqual(["Very private question of A"]);
});
