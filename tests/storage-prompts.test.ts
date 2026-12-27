import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { loadAgentConfig, saveAgentConfig } from "@/lib/agent-config";
import { getChat, putChat } from "@/lib/chats";
import { addPrompt, BUILT_IN, changePrompt, loadPrompts, ownPrompts, removePrompt, showBuiltIn } from "@/lib/prompts";
import { saveSecrets, unlockSecrets } from "@/lib/secrets";
import { choosePromptFolder } from "@/lib/settings";
import { createStorage } from "@/lib/storage";
import type { SyncRecord } from "@/lib/storage/sync";
import type { Storage } from "@/lib/storage/types";
import { FakeFolder } from "./fake-vault";
import { chat, device, fakeTurso } from "./storage-fakes";

const PASS = "a passphrase for tests";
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

/** Switches to a browser, and opens storage in it. Its database is connected if it was before. */
async function on(use: () => void, create = createStorage) {
  open.forEach((s) => s.close());
  use();
  if (!localStorage.getItem("askvault.keyBlob")) await saveSecrets({ openrouter: "k" }, PASS);
  const secrets = await unlockSecrets(PASS);
  const storage = create({ vault: vault.handle, getSecrets: () => secrets });
  open.push(storage);
  await storage.syncNow();
  return storage;
}
async function join(storage: Storage) {
  await storage.connectDatabase({ url: db.url, token: db.token }, PASS);
  await storage.syncNow();
}
const names = () => ownPrompts(loadPrompts()).map((p) => p.name).sort();
const row = () => db.rows().find((r) => r.kind === "preferences" && r.id === "prompts");

test("prompts written in two browsers before either was connected are all kept", async () => {
  const [one, two] = [device(), device()];
  const first = await on(one);
  addPrompt("From one", "1");
  addPrompt("Plan", "one's plan");
  await join(first);
  const second = await on(two);
  addPrompt("From two", "2");
  addPrompt("Plan", "two's plan");
  showBuiltIn(BUILT_IN[0].id, false);
  await join(second);
  expect(names()).toEqual(["From one", "From two", "Plan", "Plan"]);
  await on(one);
  expect(names()).toEqual(["From one", "From two", "Plan", "Plan"]);
  expect(loadPrompts().hidden).toEqual([BUILT_IN[0].id]);
});

test("an older copy in the database isn't written over by a browser that never saw it", async () => {
  const [one, two] = [device(), device()];
  const first = await on(one);
  addPrompt("Old and dear", "1");
  await join(first);
  const second = await on(two);
  // this browser has saved copies before, so its prompts have a later time
  await second.connectFolder(new FakeFolder({}, "Data", true).handle);
  addPrompt("Newer", "2");
  await second.syncNow();
  await join(second);
  expect(names()).toEqual(["Newer", "Old and dear"]);
});

test("changes and deletions travel both ways, and quiet syncs send nothing", async () => {
  const [one, two] = [device(), device()];
  const first = await on(one);
  const [a, b] = [addPrompt("A", "1"), addPrompt("B", "1")];
  await join(first);
  const second = await on(two);
  await join(second);
  changePrompt(a.id, "A", "2");
  removePrompt(b.id);
  await second.syncNow();
  const back = await on(one);
  expect(ownPrompts(loadPrompts())).toMatchObject([{ name: "A", text: "2" }]);
  db.bodies.length = 0;
  await back.syncNow();
  expect(db.bodies.join()).not.toMatch(/insert|select data/i);
  removePrompt(a.id); // the last one
  await back.syncNow();
  await on(two);
  expect(names()).toEqual([]);
});

test("one written while a sync is running isn't lost", async () => {
  const [one, two] = [device(), device()];
  const first = await on(one);
  addPrompt("There", "1");
  await join(first);
  const second = await on(two);
  const real = globalThis.fetch;
  let written = false;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (!written && String(init.body).includes("SELECT data FROM")) {
      written = true;
      addPrompt("Meanwhile", "2");
    }
    return real(url, init);
  });
  await join(second);
  expect(written).toBe(true);
  expect(names()).toEqual(["Meanwhile", "There"]);
  await second.syncNow();
  await on(one);
  expect(names()).toEqual(["Meanwhile", "There"]);
});

test("the database never sees a readable prompt, and the prompt folder stays in this browser", async () => {
  const first = await on(device());
  addPrompt("Zanzibar", "Quicksilver {{today}}");
  choosePromptFolder("v", "Lighthouse");
  await join(first);
  const sent = db.bodies.join("\n");
  const pieces = [sent, ...(sent.match(/[A-Za-z0-9+/=_-]{8,}/g) ?? []).map((s) => Buffer.from(s, "base64").toString("latin1"))].join("\n");
  for (const word of ["Zanzibar", "Quicksilver", "Lighthouse"]) expect(pieces).not.toContain(word);
  await join(await on(device()));
  expect(names()).toEqual(["Zanzibar"]);
  expect(localStorage.getItem("askvault.settings.v1")).toBeNull();
});

// ---- the data folder --------------------------------------------------------

test("prompts are a plain file in the data folder, and come back from it", async () => {
  const data = new FakeFolder({}, "Data", true);
  const first = await on(device());
  saveAgentConfig({ presets: ["terse"], custom: "" });
  await first.connectFolder(data.handle);
  expect([...data.files.keys()]).toEqual([]); // nothing was written yet
  const p = addPrompt("Plan", "What is on for {{today}}?");
  await first.syncNow();
  expect([...data.files.keys()]).toEqual(["prompts.json"]);
  expect(JSON.parse(data.files.get("prompts.json")!.text).own).toMatchObject([{ id: p.id, name: "Plan", text: "What is on for {{today}}?" }]);

  const second = await on(device());
  addPrompt("Other", "x");
  await second.connectFolder(data.handle);
  expect(names()).toEqual(["Other", "Plan"]);
  expect(loadAgentConfig().presets).toEqual([]);
  expect(JSON.parse(data.files.get("prompts.json")!.text).own).toHaveLength(2);
  const saved = data.files.get("prompts.json")!.modified;
  await second.syncNow();
  expect(data.files.get("prompts.json")!.modified).toBe(saved);
});

test.each([
  ["someone's own file", '{"title":"my prompts"}'],
  ["half a file", '{"at": 5, "own": ['],
  ["an empty file", ""],
  ["a file of a later version", JSON.stringify({ at: 5, own: [], removed: [], hidden: [], hiddenAt: 0, folders: ["new"] })],
  ["a list", "[]"],
  ["nothing", "null"],
])("%s with that name is left as it is, and said", async (_, text) => {
  const data = new FakeFolder({ "prompts.json": text }, "Data", true);
  const storage = await on(device());
  const c = chat();
  await putChat(c);
  addPrompt("Plan", "x");
  await storage.connectFolder(data.handle);
  expect(data.files.get("prompts.json")!.text).toBe(text);
  expect(names()).toEqual(["Plan"]);
  expect([...data.files.keys()]).toContain(`chats/${c.id}.json`);
  expect(storage.status().folder).toMatchObject({ state: "ready", message: expect.stringMatching(/^1 item there couldn't be read/) });
});

// ---- other versions of askvault ---------------------------------------------

test("a record of a later version is left alone", async () => {
  const [one, two] = [device(), device()];
  await join(await on(one));
  addPrompt("Plan", "x");
  await open[0].syncNow();
  const { isSound } = await vi.importActual<typeof import("@/lib/storage/records")>("@/lib/storage/records");
  const data = { ...loadPrompts(), folders: [] };
  expect(isSound({ kind: "preferences", id: "prompts", at: data.at, data })).toBe(false);
  // to a browser that can't read it, any contents look the same
  db.sql("UPDATE askvault_items SET data = 'of a later version', mark = 'm', at = at + 5 WHERE id = 'prompts'");
  const later = row();
  const second = await on(two);
  addPrompt("Mine", "y");
  await join(second);
  expect(row()).toEqual(later);
  expect(names()).toEqual(["Mine"]);
});

/** createStorage as it was before prompts: that version accepts one record of preferences, and has no prompts to load. */
async function earlierVersion(): Promise<typeof createStorage> {
  vi.resetModules();
  vi.doMock("@/lib/storage/records", async (original) => {
    const now = await original<typeof import("@/lib/storage/records")>();
    return { ...now, isSound: (r: SyncRecord) => (r.kind === "preferences" && r.id !== "assistant" ? false : now.isSound(r)) };
  });
  vi.doMock("@/lib/prompts", () => ({
    loadPrompts: () => ({ at: 0 }),
    savePrompts: () => expect.unreachable("an earlier version can't save prompts"),
    mergePrompts: () => expect.unreachable("an earlier version can't put prompts together"),
  }));
  const { createStorage: earlier } = await import("@/lib/storage");
  vi.doUnmock("@/lib/storage/records");
  vi.doUnmock("@/lib/prompts");
  vi.resetModules();
  return earlier;
}

test("an earlier version on another device neither harms the prompts nor is harmed by them", async () => {
  const earlier = await earlierVersion();
  const [now, before] = [device(), device()];
  const [c, d] = [chat(), chat()];
  await on(now);
  await putChat(c);
  addPrompt("Plan", "x");
  await join(open[0]);
  const saved = row();
  expect(saved).toMatchObject({ deleted: 0, data: expect.any(String) });

  const old = await on(before, earlier);
  await putChat(d);
  saveAgentConfig({ presets: ["terse"], custom: "" });
  await join(old);
  await old.syncNow();
  expect(await getChat(c.id)).toEqual(c);
  expect(row()).toEqual(saved);
  expect(localStorage.getItem("askvault.prompts.v1")).toBeNull();
  expect(old.status().database).toEqual(expect.objectContaining({ state: "ready", message: "1 item there couldn't be read, so nothing was changed about it." }));

  const back = await on(now);
  expect(await getChat(d.id)).toEqual(d);
  expect(names()).toEqual(["Plan"]);
  expect(loadAgentConfig().presets).toEqual(["terse"]);
  expect(back.status().database).toMatchObject({ state: "ready", message: undefined });
});
