// @vitest-environment jsdom
/** A browser that can't read the folder: opening the saved copy of the notes with the passphrase, or going on without any. */
import "fake-indexeddb/auto";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import Page from "@/app/page";
import type { FolderSource } from "@/lib/folder";
import { forgetFolders } from "@/lib/folder-store";
import { dropKept } from "@/lib/lock-store";
import { makeLock, type LockedKey } from "@/lib/lock";
import { LockedItems } from "@/lib/locked-items";
import { ServerProblem } from "@/lib/remote";
import { keepCopy } from "@/lib/saved-copy";
import { DEFAULT_SETTINGS, type Settings } from "@/lib/settings";
import { allNotes } from "@/lib/use-vault";
import { describeVault } from "@/lib/vaults";
import { engineHere } from "./engine-here";
import { fakeLocks, OFF } from "./engine-fakes";
import { serverInUse, startDesk, stopDesk } from "./fake-server";
import { FakeFolder } from "./fake-vault";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, ask, control, MODELS, press, resetApp, toolCall, type } from "./ui-app";

vi.mock("@/lib/remote", async (original) => ({
  ...(await original<typeof import("@/lib/remote")>()),
  get remote() {
    return serverInUse().remote;
  },
}));
vi.mock("@/lib/engine/client", async (original) => ({ ...(await original<typeof import("@/lib/engine/client")>()), createEngine: (source: FolderSource) => engineHere(source) }));

/* eslint-disable @typescript-eslint/no-explicit-any */
const PASSPHRASE = "four words in a row";
const V = "vault-1";
const NOTES = { "Work/Harbour plan.md": "# Launch\nThe zebra boat sails in spring.", "Work/Berths.md": "Four berths are free.", "Health/Doctor visit.md": "The giraffe pills are blue." };
let locked: LockedKey;
let key: CryptoKey;
let root: Root;
let bodies: any[];
let answer: (body: any) => Response;
const page = () => document.body.textContent!;
const notice = () => $(".standing")?.textContent ?? "";
const settings = (over: Partial<Settings> = {}) => serverInUse().put("setting", "settings", { ...DEFAULT_SETTINGS, ready: true, copies: [V], ...over });

beforeAll(async () => void ({ saved: locked, key } = await makeLock(PASSPHRASE, 100_000)));
beforeEach(async () => {
  await resetApp();
  answer = () => sse("ok");
  bodies = stubOpenRouter(MODELS, (body) => answer(body));
  Object.defineProperty(navigator, "locks", { value: fakeLocks(), configurable: true });
  Reflect.deleteProperty(window, "showDirectoryPicker"); // as in Firefox, and on a phone
  await forgetFolders();
  await dropKept();
  history.replaceState(null, "", "/");
  // the computer that has the folder was here before
  const server = serverInUse();
  server.put("vault", V, describeVault(V, "Fjord notes", Object.keys(NOTES), []));
  await new LockedItems(server.remote, "lock").save("key", JSON.stringify(locked));
  await saveCopy();
  settings();
  await stopDesk(); // the page opens its own
});
afterEach(() => {
  root.unmount();
  document.body.innerHTML = "";
});

async function saveCopy(id = V) {
  const engine = await engineHere({ kind: "handle", handle: new FakeFolder(NOTES, "Fjord notes").handle });
  await engine.configure(OFF);
  await engine.sync();
  await keepCopy({ remote: serverInUse().remote, key, vaultId: id, label: "Fjord notes", notes: await allNotes(engine), engine, signal: new AbortController().signal });
}
function show() {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<Page />);
}
async function givePassphrase(words = PASSPHRASE) {
  type(await until(() => $<HTMLTextAreaElement>(".gate textarea, [role=dialog] textarea")), words);
  await press("Open", await until(() => $("form.form")));
}
/** The passphrase was asked for already, on the way in. */
async function openCopy() {
  show();
  await givePassphrase();
  await press(/^Use the saved copy of Fjord notes/);
  await until(() => $(".app .starter"));
}

test("a browser without the folder is offered the saved copy, and opens it with the passphrase", async () => {
  await openCopy();
  await until(() => notice());
  expect(notice()).toContain("Using your saved notes, from just now.");
  expect(notice()).toContain("Changes since then aren’t in them.");
  expect(notice()).not.toContain("couldn’t be opened");
  await until(() => $(".topbar")!.textContent!.includes("3 notes, saved just now"));
  expect(control(/^Looks in: All 3 notes/)).toBeTruthy();
  expect($$(".composer label").map((l) => l.textContent)).toContain("Thorough");
  expect(JSON.stringify(serverInUse().requests) + JSON.stringify(serverInUse().saves)).not.toContain(PASSPHRASE);
});

test("the passphrase from the way in opens the copy as well, without being asked for again", async () => {
  show();
  await givePassphrase();
  await until(() => page().includes("Welcome back"));
  await press(/^Use the saved copy of Fjord notes/);
  await until(() => $(".app .starter"));
  expect($(".secret-box")).toBeNull();
});

test("asking works from the copy: what the model looks up comes out of it", async () => {
  answer = (body) => (body.messages.at(-1).role === "tool" ? sse("In spring (Work/Harbour plan.md:2).") : toolCall("search_notes", { query: "zebra" }));
  await openCopy();
  await until(() => $(".topbar")!.textContent!.includes("3 notes"));
  await ask("When does the boat sail?");
  await until(() => $(".row-assistant .md")?.textContent?.includes("In spring"));
  const found = JSON.stringify(bodies.at(-1).messages.at(-1));
  expect(found).toContain("The zebra boat sails in spring.");
  expect(found).toContain("Work/Harbour plan.md");
  expect(notice()).toContain("Using your saved notes"); // it stays
});

test("when the passphrase check can't be loaded, nothing opens, and there is another try", async () => {
  const { remote } = serverInUse();
  const { read } = remote;
  let fail = () => {};
  const waiting = new Promise<void>((done) => (fail = done));
  remote.read = async (items) => {
    if (!items.some((i) => i.kind === "lock")) return read(items);
    await waiting;
    throw new ServerProblem("database", "Your database can't be reached right now.", 503);
  };
  show();
  await until(() => page().includes("Opening askvault"));
  fail();
  expect((await until(() => $("[role=alert]"))).textContent).toContain("can't be reached");
  expect(page()).not.toContain("Welcome back"); // nothing opens before it was asked for
  remote.read = read;
  await press("Try again");
  await givePassphrase();
  await until(() => page().includes("Welcome back"));
  await press(/^Use the saved copy/);
  await until(() => $(".app .starter"));
});

test("a wrong passphrase is said plainly, and another try is possible", async () => {
  show();
  await givePassphrase("four words in a bow");
  expect((await until(() => $("[role=alert]"))).textContent).toBe("That passphrase isn’t right.");
  expect($(".app")).toBeNull();
  const field = $<HTMLTextAreaElement>(".secret-box textarea")!;
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, "four words in a bow".length]); // typing again replaces it
  await givePassphrase();
  await press(/^Use the saved copy/);
  await until(() => $(".app .starter"));
});

test("notes that can't be opened any more are counted, and the rest is there", async () => {
  const server = serverInUse();
  const { remote } = server;
  // a second part, so that one can be damaged
  const more = new FakeFolder(Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`Log/${i}.md`, `Day ${i}`])), "Fjord notes");
  const engine = await engineHere({ kind: "handle", handle: more.handle });
  await engine.configure(OFF);
  await engine.sync();
  await startDesk(server);
  await keepCopy({ remote, key, vaultId: V, label: "Fjord notes", notes: await allNotes(engine), engine, signal: new AbortController().signal });
  await stopDesk();
  const [first] = server.ids("chunk").filter((id) => !id.endsWith(".list"));
  server.put("chunk", first, "AAAA");
  await openCopy();
  await until(() => notice());
  const missing = Number(/(\d+) notes couldn’t be opened\./.exec(notice())![1]);
  expect([10, 60]).toContain(missing);
  await until(() => $(".topbar")!.textContent!.includes(`${70 - missing} notes`));
});

test("a folder that was left out since the copy was saved can't be found in it", async () => {
  settings({ excluded: { [V]: ["Health"] } });
  answer = (body) => (body.messages.at(-1).role === "tool" ? sse("Nothing.") : toolCall("search_notes", { query: "giraffe" }));
  await openCopy();
  await until(() => $(".topbar")!.textContent!.includes("2 notes"));
  await ask("Which pills?");
  await until(() => $(".row-assistant .md"));
  expect(JSON.stringify(bodies)).not.toMatch(/giraffe pills|Doctor visit/);
});

test("the same goes for a folder that only another vault with these notes leaves out, and the person is told", async () => {
  serverInUse().put("vault", "vault-2", describeVault("vault-2", "Fjord notes", Object.keys(NOTES), []));
  settings({ excluded: { "vault-2": ["Health"] } });
  answer = (body) => (body.messages.at(-1).role === "tool" ? sse("Nothing.") : toolCall("search_notes", { query: "giraffe" }));
  await openCopy();
  await until(() => $(".topbar")!.textContent!.includes("2 notes"));
  expect(page()).toContain("Health");
  await ask("Which pills?");
  await until(() => $(".row-assistant .md"));
  expect(JSON.stringify(bodies)).not.toMatch(/giraffe pills|Doctor visit/);
});

test("a copy whose passphrase is gone doesn't open with a new one, and says so", async () => {
  serverInUse().delete("lock", "key");
  show();
  const [first, second] = await until(() => (page().includes("Set your passphrase") ? $$(".gate textarea") : null));
  type(first, "another fine passphrase");
  type(second, "another fine passphrase");
  await press("Set passphrase");
  await press(/^Use the saved copy/);
  await until(() => $("[role=alert]"));
  expect($(".app")).toBeNull();
  expect(control(/^Go on without notes/)).toBeTruthy();
});

test("somebody who never saved a copy isn't offered one", async () => {
  const server = serverInUse();
  for (const id of server.ids("chunk")) server.delete("chunk", id);
  show();
  await givePassphrase();
  await until(() => control(/^Go on without notes/));
  await new Promise((r) => setTimeout(r, 50));
  expect(control(/^Use the saved copy/)).toBeUndefined();
});

test("without notes it says that the model can't read any, and offers nothing that needs them", async () => {
  show();
  await givePassphrase();
  await press(/^Go on without notes/);
  await until(() => notice());
  expect(notice()).toContain("The model can’t read your notes here.");
  const front = $(".view:not([hidden])")!;
  expect(front.querySelector(".composer")).toBeTruthy();
  expect(control(/^Looks in/, front)).toBeUndefined();
  expect($$(".composer label").map((l) => l.textContent)).not.toContain("Thorough");
  expect(page()).not.toContain("All 0 notes");

  await ask("What is a berth?");
  await until(() => $(".row-assistant .md"));
  expect(notice()).toContain("The model can’t read your notes here."); // for as long as it is so
  expect(JSON.stringify(bodies[0].tools ?? [])).not.toContain("search_notes");
});

test("from there the copy can still be opened, and the line above the message box changes", async () => {
  show();
  await givePassphrase();
  await press(/^Go on without notes/);
  await until(() => notice().includes("can’t read your notes"));
  await press("Open notes", $(".standing")!);
  await press(/^Use the saved copy/, await until(() => $(".open-notes")));
  await until(() => notice().includes("Using your saved notes"));
  await until(() => $(".topbar")!.textContent!.includes("3 notes"));
});
