// @vitest-environment jsdom
/** What the askvault from before accounts left in a browser: it is shown, can be saved as a file and deleted, and goes nowhere. */
import { IDBFactory } from "fake-indexeddb";
import "fake-indexeddb/auto";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Page from "@/app/page";
import { readBackup } from "@/lib/backup";
import { getChat } from "@/lib/chats";
import { keepFolder, keptFolders } from "@/lib/folder-store";
import { getReport } from "@/lib/reports";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { allSaved, serverInUse, startDesk, stopDesk } from "./fake-server";
import { FakeFolder } from "./fake-vault";
import { stubOpenRouter, sse, until } from "./helpers";
import { chat, report } from "./storage-samples";
import { $, control, MODELS, press, resetApp } from "./ui-app";
import { unlocked } from "./unlocked";

vi.mock("@/lib/remote", async (original) => ({
  ...(await original<typeof import("@/lib/remote")>()),
  get remote() {
    return serverInUse().remote;
  },
}));

/* eslint-disable @typescript-eslint/no-explicit-any */
const NOTE = "The zebra boat sails in spring.";
/** As the old version saved it, with the text of a note in what a tool found. */
const oldChat = chat({
  id: "c1", title: "Boats",
  messages: [
    { id: "q", role: "user", parts: [{ type: "text", text: "When does the boat sail?" }] },
    { id: "a", role: "assistant", parts: [{ type: "tool-read_note", toolCallId: "t", state: "output-available", input: { path: "Work/Boat.md" }, output: { path: "Work/Boat.md", content: NOTE, page: 1, pages: 1, modifiedAt: "2026-01-02T00:00:00.000Z" } }, { type: "text", text: "In April." }] },
  ] as any,
});

let root: Root | null;
let files: FakeFolder;
/** What went out of the browser, other than through the made-up server, which writes down its own. */
let sent: string[];
let made: Blob[];

beforeEach(async () => {
  await resetApp();
  await stopDesk();
  globalThis.indexedDB = new IDBFactory();
  files = new FakeFolder({}, "", true);
  Object.defineProperty(navigator, "storage", { value: { getDirectory: async () => files.handle }, configurable: true });
  vi.stubGlobal("structuredClone", (v: unknown) => v); // a real browser can store folder handles, but these can't be copied
  history.replaceState(null, "", "/");
  stubOpenRouter(MODELS, () => sse("ok"));
  sent = [];
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: any, init: any) => {
    sent.push(`${String(url?.url ?? url)} ${init?.body ?? ""}`);
    return rest(url, init);
  });
  made = [];
  URL.createObjectURL = (blob) => (made.push(blob as Blob), "blob:made-up");
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  root = null;
});
afterEach(() => {
  leave();
  vi.restoreAllMocks();
});

const newDb = (name: string, stores: Record<string, unknown[]>) =>
  new Promise<void>((resolve, reject) => {
    const req = indexedDB.open(name, 3);
    req.onupgradeneeded = () => {
      for (const [store, values] of Object.entries(stores)) {
        const made = req.result.createObjectStore(store, { keyPath: "id" });
        for (const v of values) made.put(v);
      }
    };
    req.onsuccess = () => (req.result.close(), resolve());
    req.onerror = () => reject(req.error);
  });
const databases = async () => (await indexedDB.databases()).map((d) => d.name).sort();
const inLocalStorage = () => Object.keys(localStorage).sort();

/** Everything the old version could leave, next to things that aren't its own. */
async function leftBehind() {
  await newDb("askvault", { chats: [oldChat, chat({ id: "c2", title: "Kitchen" })], reports: [report({ id: "r1", state: "running" })], handles: [], state: [] });
  localStorage.setItem("askvault.keyBlob", JSON.stringify({ salt: "s", data: "locked-key" }));
  localStorage.setItem("askvault.model", "maker/steady");
  localStorage.setItem("askvault.settings.v1", JSON.stringify({ excluded: ["Health"] }));
  localStorage.setItem("askvault.prompts.v1", JSON.stringify({ at: 1, own: [{ id: "p1", at: 1, name: "Pelican", text: "Look for pelicans", place: 0 }], removed: [], hidden: [], hiddenAt: 0 }));
  files.write("askvault-index-3f2a/index.db", NOTE);
  localStorage.setItem("askvault.layout.v1", JSON.stringify({ sidebar: 300 }));
  localStorage.setItem("someone-else", "stays");
  await newDb("someone-else", { things: [] });
  files.write("someone-else/data", "stays");
}

/** Not signed in, unless told otherwise. */
function show(signedIn = false) {
  const server = serverInUse();
  if (!signedIn) server.me = { ...server.me, person: null, database: null, key: null };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<Page />);
}
function leave() {
  root?.unmount();
  root = null;
  document.body.innerHTML = "";
}
const notice = () => $("aside.old-data");
const pause = () => new Promise((r) => setTimeout(r, 60));

// ---- when it is shown ---------------------------------------------------------------

test("somebody new sees nothing about it, and looking for it leaves nothing in the browser", async () => {
  localStorage.setItem("askvault.layout.v1", "{}"); // of this version
  show();
  await until(() => control("Continue with Google"));
  await pause();
  expect(notice()).toBeNull();
  expect(await databases()).toEqual([]);
  expect(inLocalStorage()).toEqual(["askvault.layout.v1"]);
});

test("what is there is counted, before and after signing in", async () => {
  await leftBehind();
  show();
  expect((await until(notice)).textContent).toContain("2 chats, 1 report, 1 prompt of your own and your encrypted key.");
  leave();

  serverInUse().me = { ...serverInUse().me, person: { id: "ada", name: "Ada", email: "ada@example.test", work: false }, database: { kind: "postgresql", host: "db.example.test" } };
  serverInUse().put("setting", "settings", { ...DEFAULT_SETTINGS, ready: true });
  await unlocked();
  show(true);
  await until(() => control(/^Go on without notes/));
  await until(notice);
});

test("with settings alone there is nothing to save as a file, but it can be deleted", async () => {
  localStorage.setItem("askvault.model", "maker/steady");
  show();
  await until(notice);
  expect(control("Save as a file")).toBeUndefined();
  await press("Delete it");
  await press("Delete it for good?");
  await until(() => $(".old-data[role=status]"));
  expect(inLocalStorage()).toEqual([]);
});

// ---- later ---------------------------------------------------------------------------

test("it can wait: nothing stands in the way, nothing goes by itself, and it is said again the next time", async () => {
  await leftBehind();
  const before = [await databases(), inLocalStorage(), [...files.files.keys()]];
  show();
  await until(notice);
  expect(control("Continue with Google")).toBeTruthy();
  await press("Delete it");
  control("Delete it for good?")!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); // not now after all
  await until(() => control("Delete it"));
  leave();
  show();
  await until(notice);
  expect([await databases(), inLocalStorage(), [...files.files.keys()]]).toEqual(before);
});

// ---- as a file --------------------------------------------------------------------------

test("the file has everything that was written, but not the key, and it can be brought into an account", async () => {
  await leftBehind();
  show();
  await until(notice);
  await press("Save as a file");
  const text = await (await until(() => made[0])).text();
  const file = JSON.parse(text);
  expect(file.chats.map((c: any) => c.id).sort()).toEqual(["c1", "c2"]);
  expect(file.chats[0]).toEqual(JSON.parse(JSON.stringify(oldChat)));
  expect(file.reports).toMatchObject([{ id: "r1", state: "paused" }]); // nothing goes on reading it
  expect(text).toContain("Look for pelicans");
  expect(text).not.toContain("locked-key");
  expect(await databases()).toContain("askvault"); // it is still there

  const { server } = await startDesk();
  expect(await readBackup(file)).toEqual({ chats: 2, reports: 1, damaged: 0 });
  await allSaved();
  expect((await getChat("c1"))!.title).toBe("Boats");
  expect((await getReport("r1"))!.title).toBe(report().title);
  expect(server.everything()).toContain("In April.");
  expect(server.everything()).not.toContain("zebra"); // the text of notes stays out, as with every other chat
  await stopDesk();
});

// ---- deleting ----------------------------------------------------------------------------

test("deleting asks once more, and takes what is askvault's and nothing else", async () => {
  await leftBehind();
  await keepFolder("v1", new FakeFolder({}, "Fjord").handle); // of this version
  show();
  await until(notice);
  await press("Delete it");
  expect(await databases()).toContain("askvault");
  await press("Delete it for good?");
  await until(() => $(".old-data[role=status]"));
  expect(await databases()).toEqual(["askvault-folder", "someone-else"]);
  expect(await keptFolders()).toHaveLength(1);
  expect(inLocalStorage()).toEqual(["askvault.layout.v1", "someone-else"]);
  expect([...files.files.keys()]).toEqual(["someone-else/data"]);
  leave();
  show();
  await until(() => control("Continue with Google"));
  await pause();
  expect(notice()).toBeNull();
});

test("while the old askvault is open in another tab it says so, and nothing is half deleted", async () => {
  await leftBehind();
  const other = await new Promise<IDBDatabase>((resolve) => {
    const req = indexedDB.open("askvault");
    req.onsuccess = () => resolve(req.result);
  });
  show();
  await until(notice);
  await press("Delete it");
  await press("Delete it for good?");
  expect((await until(() => $("aside.old-data [role=alert]"))).textContent).toContain("still open in another tab");
  expect(inLocalStorage()).toContain("askvault.keyBlob");
  expect([...files.files.keys()]).toContain("askvault-index-3f2a/index.db");
  other.close();
  await press("Delete it");
  await press("Delete it for good?");
  await until(() => $(".old-data[role=status]"));
  expect(files.files.has("askvault-index-3f2a/index.db")).toBe(false);
});

test("when the index with the text of the notes can't be deleted, it isn't forgotten", async () => {
  await leftBehind();
  files.revoked = true;
  show();
  await until(notice);
  await press("Delete it");
  await press("Delete it for good?");
  await until(() => $("aside.old-data [role=alert]"));
  leave();
  files.revoked = false;
  show();
  await until(notice); // it is still offered on the next visit
  await press("Delete it");
  await press("Delete it for good?");
  await until(() => $(".old-data[role=status]"));
  expect([...files.files.keys()]).toEqual(["someone-else/data"]);
});

// ---- nowhere else ---------------------------------------------------------------------------

test("nothing of it is sent anywhere, whatever is done with it", async () => {
  await leftBehind();
  show();
  await until(notice);
  await press("Save as a file");
  await until(() => made.length);
  await press("Delete it");
  await press("Delete it for good?");
  await until(() => $(".old-data[role=status]"));
  await pause();
  expect(serverInUse().saves).toEqual([]);
  expect(sent.join("\n")).not.toMatch(/zebra|boat|April|Kitchen|pelican|locked-key|Health|steady/i);
});
