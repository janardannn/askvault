import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { loadAgentConfig, saveAgentConfig } from "@/lib/agent-config";
import type { UIMessage } from "ai";
import { deleteChat, getChat, listChats, newChatId, putChat, saveTurn, setThorough } from "@/lib/chats";
import { getReport, putReport } from "@/lib/reports";
import { changePassphrase, saveSecrets, unlockSecrets, WrongPassphrase, type Secrets } from "@/lib/secrets";
import { createStorage } from "@/lib/storage";
import type { Storage } from "@/lib/storage/types";
import { chatFor, thoroughIn } from "@/lib/thorough";
import { FakeFolder } from "./fake-vault";
import { chat, device, fakeTurso, report } from "./storage-fakes";

const PASS = "a passphrase for tests";
const KEY = "openrouter-key-for-tests";
const vault = new FakeFolder({ "a.md": "secret note" }, "Garden");
let db: ReturnType<typeof fakeTurso>;
let open: Storage[] = [];
beforeEach(() => {
  db = fakeTurso();
});
afterEach(() => {
  open.forEach((s) => s.close());
  open = [];
  vi.unstubAllGlobals();
});

/** Switches to a browser with a saved key, and opens storage in it. */
async function on(use: () => void, pass = PASS) {
  open.forEach((s) => s.close());
  use();
  if (!localStorage.getItem("askvault.keyBlob")) await saveSecrets({ openrouter: KEY }, pass);
  const secrets: Secrets = await unlockSecrets(pass);
  const storage = createStorage({ vault: vault.handle, getSecrets: () => secrets });
  open.push(storage);
  return storage;
}
const cfg = () => ({ url: db.url, token: db.token });
async function join(storage: Storage, pass = PASS) {
  const secrets = await storage.connectDatabase(cfg(), pass);
  await storage.syncNow();
  return secrets;
}

test("a second device with the same passphrase joins and reads everything", async () => {
  const [one, two] = [device(), device()];
  const [c, r] = [chat(), report()];
  const first = await on(one);
  await putChat(c);
  await putReport(r);
  saveAgentConfig({ presets: ["terse"], custom: "Call me Sam" });
  const secrets = await join(first);
  expect(secrets).toMatchObject({ openrouter: KEY, database: { token: db.token } });
  expect(secrets.syncKey).toBeTruthy();
  expect(await unlockSecrets(PASS)).toEqual(secrets);
  expect(first.status().database).toMatchObject({ name: "garden-me.turso.io", state: "ready" });
  expect(db.rows().map((x) => x.kind).sort()).toEqual(["chat", "key", "preferences", "report"]);

  const second = await on(two);
  const incoming = vi.fn();
  second.onIncoming(incoming);
  await join(second);
  expect(await getChat(c.id)).toEqual(c);
  expect(await getReport(r.id)).toEqual(r);
  expect(loadAgentConfig()).toEqual({ presets: ["terse"], custom: "Call me Sam" });
  expect(incoming).toHaveBeenCalled();
});

test("edits and deletions travel both ways, and quiet syncs send nothing", async () => {
  const [one, two] = [device(), device()];
  const [a, b] = [chat(), chat()];
  await on(one);
  await putChat(a);
  await putChat(b);
  await join(open[0]);
  await join(await on(two));
  await putChat({ ...a, title: "Edited there", updatedAt: Date.now() });
  await deleteChat(b.id);
  await open[1].syncNow();

  const back = await on(one);
  await back.syncNow();
  expect((await listChats()).map((c) => c.title)).toEqual(["Edited there"]);
  db.bodies.length = 0;
  await back.syncNow();
  expect(db.bodies.join()).not.toMatch(/insert/i);
  expect(db.bodies.join()).not.toMatch(/select data/i); // nothing is downloaded again either
});

test("a deleted chat's contents don't stay in the database", async () => {
  const storage = await on(device());
  const c = chat();
  await putChat(c);
  await join(storage);
  await deleteChat(c.id);
  await storage.syncNow();
  expect(db.rows().find((r) => r.id === c.id)).toMatchObject({ deleted: 1, data: null, mark: expect.any(String) });
});

test("nothing readable is ever uploaded: no text, titles, paths, keys or tokens", async () => {
  const storage = await on(device());
  await putChat(chat({
    title: "Zanzibar trip", vaultLabel: "Heliotrope",
    messages: [{ id: "m", role: "assistant", parts: [{ type: "tool-read_note", toolCallId: "t", state: "output-available", input: { path: "Diary/Wednesday.md" }, output: { content: "Umbrellas everywhere" } }] }] as never,
  }));
  await putReport(report({ title: "Quicksilver report", question: "Whither mangoes?", vaultLabel: "Heliotrope" }));
  saveAgentConfig({ presets: [], custom: "Speak like a lighthouse" });
  const { syncKey } = await join(storage);
  await changePassphrase(PASS, "another passphrase");
  await storage.passphraseChanged("another passphrase");
  await storage.testDatabase(cfg());
  await storage.disconnectDatabase("another passphrase", { deleteRemote: true });

  const secrets = [
    "Zanzibar", "Heliotrope", "Diary", "Wednesday", "Umbrellas", "Quicksilver", "mangoes", "pricing", "raised it", "went up",
    "lighthouse", "secret note", "Garden", KEY, db.token, syncKey!, PASS, "another passphrase",
  ];
  const sent = db.bodies.join("\n");
  expect(sent).toContain("askvault_"); // the check below looked at something
  const pieces = [sent, ...(sent.match(/[A-Za-z0-9+/=_-]{8,}/g) ?? []).map((s) => Buffer.from(s, "base64").toString("latin1"))];
  for (const secret of secrets) {
    // base64 of a string depends on where it starts, so look for all three
    const encoded = [0, 1, 2].map((shift) => Buffer.from("x".repeat(shift) + secret).toString("base64").slice(shift ? 4 : 0, -4)).filter((s) => s.length > 5);
    for (const piece of pieces) expect(piece.toLowerCase()).not.toContain(secret.toLowerCase());
    for (const code of encoded) expect(sent).not.toContain(code);
  }
});

test("a wrong passphrase is explained, and never replaces the key that is there", async () => {
  const [one, two] = [device(), device()];
  await on(one);
  const c = chat();
  await putChat(c);
  await join(open[0]);
  const locked = db.rows().find((r) => r.kind === "key");

  const other = "a different passphrase";
  const second = await on(two, other);
  await putChat(chat());
  await expect(second.connectDatabase(cfg(), other)).rejects.toThrow(/different passphrase/);
  await second.syncNow();
  expect(db.rows().find((r) => r.kind === "key")).toEqual(locked);
  expect(db.rows()).toHaveLength(2);
  expect(second.status().database).toBeNull();
  expect((await unlockSecrets(other)).database).toBeUndefined();
});

test("a wrong passphrase for this browser changes nothing and asks nobody", async () => {
  const storage = await on(device());
  await expect(storage.connectDatabase(cfg(), "nope")).rejects.toThrow(WrongPassphrase);
  await expect(storage.disconnectDatabase("nope", { deleteRemote: true })).rejects.toThrow(WrongPassphrase);
  expect(db.bodies).toEqual([]);
});

test("after the passphrase changes, other devices join with the new one", async () => {
  const [one, two] = [device(), device()];
  const c = chat();
  const first = await on(one);
  await putChat(c);
  await join(first);
  await changePassphrase(PASS, "the new passphrase");
  await first.passphraseChanged("the new passphrase");
  const second = await on(two, "the new passphrase");
  await join(second, "the new passphrase");
  expect(await getChat(c.id)).toEqual(c);
  const third = await on(device());
  await expect(third.connectDatabase(cfg(), PASS)).rejects.toThrow(/different passphrase/);
});

test("a passphrase changed without a connection reaches the database later", async () => {
  const use = device();
  const first = await on(use);
  await join(first);
  db.instead = () => {
    throw new TypeError("Failed to fetch");
  };
  await changePassphrase(PASS, "the new passphrase");
  // the settings screen explains this, and the next sync tries again
  await expect(first.passphraseChanged("the new passphrase")).rejects.toThrow(/reach/);
  db.instead = null;
  await (await on(use, "the new passphrase")).syncNow();
  const second = await on(device(), "the new passphrase");
  await expect(join(second, "the new passphrase")).resolves.toBeTruthy();
});

test("two devices connecting an empty database at once share one key", async () => {
  const [one, two] = [device(), device()];
  const first = await on(one);
  // the second device sets its key up between the first one's look and its write
  const real = globalThis.fetch;
  let raced = false;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (!raced && String(init.body).includes("INSERT INTO")) {
      raced = true;
      await join(await on(two));
      one();
    }
    return real(url, init);
  });
  const mine = await first.connectDatabase(cfg(), PASS);
  two();
  expect((await unlockSecrets(PASS)).syncKey).toBe(mine.syncKey);
  expect(db.rows().filter((r) => r.kind === "key")).toHaveLength(1);
});

test("disconnecting can delete the copy, and other devices then say so instead of filling it again", async () => {
  const [one, two] = [device(), device()];
  await on(one);
  await putChat(chat());
  await join(open[0]);
  await join(await on(two));

  const back = await on(one);
  const secrets = await back.disconnectDatabase(PASS, { deleteRemote: true });
  expect(secrets.database).toBeUndefined();
  expect(db.hasTable()).toBe(false);
  expect(back.status().database).toBeNull();
  expect(await listChats()).toHaveLength(1); // the browser's own copy stays

  const other = await on(two);
  await other.syncNow();
  expect(other.status().database).toMatchObject({ state: "error", message: expect.stringMatching(/no longer holds/) });
  expect(db.hasTable()).toBe(false);
});

test("disconnecting without deleting leaves the copy, and connecting again works", async () => {
  const storage = await on(device());
  const c = chat();
  await putChat(c);
  await join(storage);
  await storage.disconnectDatabase(PASS, { deleteRemote: false });
  const rows = db.rows().length;
  await storage.syncNow();
  expect(db.rows()).toHaveLength(rows);
  await join(storage);
  expect(storage.status().database?.state).toBe("ready");
});

test("a row that can't be unlocked is left alone, and the rest still syncs", async () => {
  const [one, two] = [device(), device()];
  const [a, b] = [chat(), chat()];
  await on(one);
  await putChat(a);
  await putChat(b);
  await join(open[0]);
  // someone with access to the database moves one chat's contents to another
  db.sql("UPDATE askvault_items SET data = (SELECT data FROM askvault_items WHERE id = ?) WHERE id = ?", b.id, a.id);
  const second = await on(two);
  await join(second);
  expect((await listChats()).map((c) => c.id)).toEqual([b.id]);
  expect(second.status().database).toMatchObject({ state: "ready", message: expect.stringMatching(/1 .*couldn't be read/) });
});

test.each(["damaged", "too large to read"])("a chat with a plan is still copied when its older row is %s", async (trouble) => {
  const storage = await on(device());
  const [q, a] = chatFor(report({ id: "r1" }), "c1").messages;
  const plan = { ...a, parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" } } }] } as UIMessage;
  const c = chat({ id: "c1", updatedAt: 100, messages: [q, plan] }); // a reading can have been started in it elsewhere
  await putChat(c);
  await join(storage);
  const row = db.rows().find((r) => r.id === "c1")!;
  if (trouble === "damaged") db.sql("UPDATE askvault_items SET data = ? WHERE id = 'c1'", row.data!.slice(0, -8));
  else {
    const usual = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const { requests } = JSON.parse(String(init.body)) as { requests: { stmt?: { sql: string; args: { value: string }[] } }[] };
      const at = requests.findIndex((r) => r.stmt?.sql.startsWith("SELECT data") && r.stmt.args[1].value === "c1");
      const answer = await (await usual(url, init)).json();
      if (at >= 0) answer.results[at] = { type: "error", error: { message: "Response is too large" } };
      return Response.json(answer);
    });
  }
  // nothing is newer here, so it is only mentioned
  await storage.syncNow();
  expect(db.rows().find((r) => r.id === "c1")!.at).toBe(100);

  await saveTurn({ id: "c1", messages: [...c.messages, { id: "q2", role: "user", parts: [{ type: "text", text: "And the moorings?" }] }] as UIMessage[], model: "a/b", vaultLabel: "Garden" });
  await storage.syncNow();
  await storage.syncNow();
  expect(db.rows().find((r) => r.id === "c1")!.at).toBe((await getChat("c1"))!.updatedAt);
  expect(storage.status().database?.message).toBeUndefined();
});

test("a deletion made without the key is ignored and mentioned, for chats, reports and preferences", async () => {
  const storage = await on(device());
  const [c, r] = [chat(), report()];
  await putChat(c);
  await putReport(r);
  saveAgentConfig({ presets: ["terse"], custom: "" });
  await join(storage);
  // someone with the token, but not the passphrase, clears the database
  db.sql("UPDATE askvault_items SET deleted = 1, at = at + 1, data = NULL WHERE kind <> 'key'");
  const incoming = vi.fn();
  storage.onIncoming(incoming);
  await storage.syncNow();
  expect(await getChat(c.id)).toEqual(c);
  expect(await getReport(r.id)).toEqual(r);
  expect(loadAgentConfig().presets).toEqual(["terse"]);
  expect(incoming).not.toHaveBeenCalled();
  expect(storage.status().database).toMatchObject({ state: "ready", message: expect.stringMatching(/^3 deletions there weren't made by your devices, so they were ignored\.$/) });
  // an edit made here since is newer, so it goes back up
  await putChat({ ...c, title: "Still here", updatedAt: Date.now() });
  await storage.syncNow();
  expect(db.rows().find((x) => x.id === c.id)).toMatchObject({ deleted: 0, data: expect.any(String) });
  expect(storage.status().database!.message).toMatch(/^2 deletions/);
});

test("the mark of a deletion can't be reused for another item or another time", async () => {
  const storage = await on(device());
  const [a, b] = [chat(), chat()];
  await putChat(a);
  await putChat(b);
  await join(storage);
  await deleteChat(a.id);
  await storage.syncNow();
  const [{ mark, at }] = db.rows().filter((x) => x.id === a.id);
  db.sql("UPDATE askvault_items SET deleted = 1, data = NULL, mark = ?, at = ? WHERE id = ?", mark, at, b.id);
  await storage.syncNow();
  expect(await getChat(b.id)).toEqual(b);
  // the chat comes back later, and the old deletion is played again with a newer time
  await putChat({ ...a, updatedAt: at + 5 });
  await storage.syncNow();
  db.sql("UPDATE askvault_items SET deleted = 1, data = NULL, mark = ?, at = ? WHERE id = ?", mark, at + 9, a.id);
  await storage.syncNow();
  expect((await listChats()).map((c) => c.id).sort()).toEqual([a.id, b.id].sort());
  // played as it was, it is simply out of date, and is put right
  db.sql("UPDATE askvault_items SET deleted = 1, data = NULL, mark = ?, at = ? WHERE id = ?", mark, at, a.id);
  await storage.syncNow();
  expect(await getChat(a.id)).not.toBeNull();
  expect(db.rows().find((x) => x.id === a.id)).toMatchObject({ deleted: 0, at: at + 5 });
});

test("a deletion from another of the user's devices still counts", async () => {
  const [one, two] = [device(), device()];
  const c = chat();
  await on(one);
  await putChat(c);
  await join(open[0]);
  await join(await on(two));
  await deleteChat(c.id);
  await open[1].syncNow();
  const back = await on(one);
  await back.syncNow();
  expect(await getChat(c.id)).toBeNull();
  expect(back.status().database).toMatchObject({ state: "ready", message: undefined });
  // and a browser that never had it says nothing about it
  const third = await on(device());
  await join(third);
  expect(third.status().database).toMatchObject({ state: "ready", message: undefined });
});

test("testing a connection says what it found and changes nothing", async () => {
  const storage = await on(device());
  expect(await storage.testDatabase(cfg())).toEqual({ ok: true, message: expect.stringMatching(/ready/) });
  expect(db.hasTable()).toBe(false);
  await join(storage);
  expect(await storage.testDatabase({ ...cfg(), url: "https://garden-me.turso.io/" })).toEqual({ ok: true, message: expect.stringMatching(/already holds/) });
});

test("addresses: libsql and https work, plain http only on this computer", async () => {
  const storage = await on(device());
  const said = async (url: string) => (await storage.testDatabase({ url, token: "t" })).message;
  for (const bad of ["http://garden-me.turso.io", "ftp://x", "garden", "", "javascript:alert(1)"]) {
    expect(await storage.testDatabase({ url: bad, token: "t" })).toMatchObject({ ok: false });
  }
  expect(await said("http://garden-me.turso.io")).toMatch(/https/);
  expect(db.bodies).toEqual([]);
  let asked = "";
  db.instead = (url) => {
    asked = url;
    return Response.json({ results: [] });
  };
  await said("http://localhost:8080");
  expect(asked).toBe("http://localhost:8080/v2/pipeline");
});

test("each kind of trouble has its own message, and none of them is an exception", async () => {
  const storage = await on(device());
  const said = async (instead: typeof db.instead, online = true) => {
    vi.stubGlobal("navigator", { onLine: online });
    db.instead = instead;
    const got = await storage.testDatabase(cfg());
    expect(got.ok).toBe(false);
    expect(got.message).not.toContain(db.token);
    return got.message;
  };
  const unreachable = () => {
    throw new TypeError("Failed to fetch");
  };
  expect((await storage.testDatabase({ ...cfg(), token: "wrong" })).message).toMatch(/rejected this token/);
  expect((await storage.testDatabase({ ...cfg(), token: "two\nlines" })).message).toMatch(/isn't a token/);
  expect(await said(() => new Response("Host not found", { status: 404 }))).toMatch(/address/i);
  expect(await said(() => new Response("asleep", { status: 503 }))).toMatch(/asleep/i);
  expect(await said(unreachable, false)).toMatch(/offline/i);
  expect(await said(unreachable)).toMatch(/couldn't reach/i);
  // Chrome hides the answer when a site doesn't allow requests from web pages
  expect(await said((_url, init) => (init.mode === "no-cors" ? new Response() : unreachable()))).toMatch(/CORS/);
  expect(await said(() => new Response("<html>"))).toMatch(/address/i);
});

test("a token that can't write is explained when connecting", async () => {
  db.readOnly = true;
  const storage = await on(device());
  await expect(storage.connectDatabase(cfg(), PASS)).rejects.toThrow(/read and write/);
  expect((await unlockSecrets(PASS)).database).toBeUndefined();
});

test("one item the database refuses doesn't stop the others", async () => {
  const storage = await on(device());
  const chats = [chat(), chat(), chat({ messages: [{ id: "m", role: "user", parts: [{ type: "text", text: "x".repeat(1_500_000) }] }] as never })];
  for (const c of chats) await putChat(c);
  db.refuse = (args) => String(args[5] ?? "").length > 1_500_000;
  await join(storage);
  expect(db.rows().filter((r) => r.kind === "chat").map((r) => r.id).sort()).toEqual([chats[0].id, chats[1].id].sort());
  expect(storage.status().database).toMatchObject({ state: "ready", message: expect.stringMatching(/1 .*couldn't be saved/) });
});

test("an older version never replaces a newer one, even when both devices save at once", async () => {
  const c = chat();
  const first = await on(device());
  await putChat(c);
  await join(first);
  // the other device saves a later edit between this one's look and its write
  const real = globalThis.fetch;
  let raced = false;
  await putChat({ ...c, title: "Earlier edit", updatedAt: 200 });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (!raced && String(init.body).includes("DO UPDATE")) {
      raced = true;
      db.sql("UPDATE askvault_items SET at = 300, data = 'newer' WHERE id = ?", c.id);
    }
    return real(url, init);
  });
  await first.syncNow();
  expect(raced).toBe(true);
  expect(db.rows().find((r) => r.id === c.id)).toMatchObject({ at: 300, data: "newer" });
});

test("a failing database never blocks or loses local chats, and the folder still syncs", async () => {
  const storage = await on(device());
  await join(storage);
  const data = new FakeFolder({}, "Data", true);
  db.instead = () => {
    throw new TypeError("Failed to fetch");
  };
  const c = chat();
  await putChat(c);
  await storage.connectFolder(data.handle);
  await storage.syncNow();
  expect(storage.status().database?.state).toBe("error");
  expect(storage.status().folder?.state).toBe("ready");
  expect([...data.files.keys()]).toEqual([`chats/${c.id}.json`]);
  db.instead = null;
  await storage.syncNow();
  expect(storage.status().database).toMatchObject({ state: "ready", message: undefined });
  expect(db.rows().some((r) => r.id === c.id)).toBe(true);
});

test("what arrives from the database also reaches the folder in the same sync", async () => {
  const [one, two] = [device(), device()];
  const c = chat();
  await on(one);
  await putChat(c);
  await join(open[0]);
  const second = await on(two);
  const data = new FakeFolder({}, "Data", true);
  await second.connectFolder(data.handle);
  await join(second);
  expect([...data.files.keys()]).toContain(`chats/${c.id}.json`);
});

test("preferences: a new browser takes what is there, and the latest change wins", async () => {
  const [one, two] = [device(), device()];
  await on(one);
  saveAgentConfig({ presets: ["terse"], custom: "" });
  await join(open[0]);
  await join(await on(two));
  expect(loadAgentConfig().presets).toEqual(["terse"]);
  saveAgentConfig({ presets: [], custom: "" }); // turned off again
  await open[1].syncNow();
  await (await on(one)).syncNow();
  expect(loadAgentConfig().presets).toEqual([]);
});

test("a tick on a second device doesn't throw out the reading that the first one started", async () => {
  const [one, two] = [device(), device()];
  const { messages } = chatFor(report({ id: "r1" }), "c1");
  const plan = { ...messages[1], parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" } } }] } as unknown as UIMessage;
  const held = async () => thoroughIn((await getChat("c1"))!.messages[1])?.report;
  const first = await on(one);
  await putChat({ ...chatFor(report({ id: "r1" }), "c1"), messages: [messages[0], plan] });
  await join(first);
  const second = await on(two);
  await join(second); // both show the plan

  await setThorough("c1", plan.id, { scope: { kind: "relevant" }, off: ["x.md"] }); // unticked here, and not copied yet
  const again = await on(one);
  await setThorough("c1", plan.id, { scope: { kind: "relevant" }, report: "r1" }); // started there
  await again.syncNow();
  const later = await on(two);
  await setThorough("c1", plan.id, { scope: { kind: "relevant" }, off: ["x.md", "y.md"] });
  await later.syncNow();
  expect(later.status().database).toMatchObject({ state: "ready", message: undefined });
  expect(await held()).toBe("r1");
  await (await on(one)).syncNow();
  expect(await held()).toBe("r1");
});

test("two devices that each go on from the same older report keep both conversations", async () => {
  const [one, two] = [device(), device()];
  const r = report({ id: "r1" });
  const say = (id: string, role: string, text: string) => ({ id, role, parts: [{ type: "text", text }] }) as unknown as UIMessage;
  const goOn = async (name: string) => {
    const { id, messages } = chatFor(r, newChatId());
    await saveTurn({ id, messages: [...messages, say(`q${name}`, "user", `${name} asks`), say(`a${name}`, "assistant", `${name} answer`)], model: "a/b", vaultLabel: "Garden" });
  };
  const first = await on(one);
  await goOn("Laptop");
  await join(first);
  const second = await on(two);
  await goOn("Desktop");
  await join(second);
  expect(JSON.stringify(await listChats())).toMatch(/Laptop answer/);
  expect(JSON.stringify(await listChats())).toMatch(/Desktop answer/);
});
