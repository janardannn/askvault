// @vitest-environment jsdom
/** The parts of Settings that are about where everything is saved: moving to another database, letting go of it, files with chats, the saved copy of the notes, and how many people use the site. */
import "fake-indexeddb/auto";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Usage } from "@/lib/api";
import { listChats, putChat } from "@/lib/chats";
import { dropKept } from "@/lib/lock-store";
import { makeLock, type LockedKey } from "@/lib/lock";
import { LockedItems } from "@/lib/locked-items";
import { listReports, putReport } from "@/lib/reports";
import { openCopy, savedCopies } from "@/lib/saved-copy";
import { ServerProblem } from "@/lib/remote";
import { getSettings, saveSettings } from "@/lib/settings";
import type { Account } from "@/lib/use-account";
import type { Workspace } from "@/lib/workspace";
import { fakeLocks } from "./engine-fakes";
import { allSaved, serverInUse, startDesk } from "./fake-server";
import { fakePasskeys } from "./fake-passkeys";
import type { FakeOptions } from "./fake-workspace";
import { sse, stubOpenRouter, until } from "./helpers";
import { chat, report } from "./storage-samples";
import { ADA, $, $$, closeApp, control, eventually, MODELS, openApp, press, resetApp, type } from "./ui-app";

// the copy waits a few seconds after a change, and tests don't
vi.mock("@/lib/use-copy", async (original) => {
  const all = await original<typeof import("@/lib/use-copy")>();
  return { ...all, useCopy: (workspace: Workspace, vault: Parameters<typeof all.useCopy>[1]) => all.useCopy(workspace, vault, 10) };
});

const ADDRESS = "postgresql://ada:hidden-word@new.example.test/main";
const PASSPHRASE = "four words in a row";
let locked: LockedKey;
let key: CryptoKey;
let files: { name: string; blob: Blob }[];

beforeAll(async () => void ({ saved: locked, key } = await makeLock(PASSPHRASE, 100_000)));
beforeEach(async () => {
  await resetApp();
  await dropKept();
  Object.defineProperty(navigator, "locks", { value: fakeLocks(), configurable: true });
  files = [];
  let last: Blob;
  URL.createObjectURL = (blob) => ((last = blob as Blob), "blob:made-up");
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    files.push({ name: this.download, blob: last });
  });
});
afterEach(async () => {
  await closeApp();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "credentials");
  Reflect.deleteProperty(globalThis, "PublicKeyCredential");
});

const body = () => $(".settings-body")!;
const result = () => $(".settings-body .set-result")?.textContent ?? "";
const pause = (ms = 80) => new Promise((r) => setTimeout(r, ms));

async function show(section: string, opts: FakeOptions & { account?: Partial<Account>; withLock?: boolean } = {}) {
  stubOpenRouter(MODELS, () => sse("ok"));
  const fake = await openApp({ ...opts, ...(opts.withLock && { remote: serverInUse().remote }) });
  await press("Settings");
  await press(section, await until(() => $(".settings-nav")));
  await until(() => $(".settings-body h3"));
  return fake;
}

/** Answers for the account's own addresses, in the order they were asked. Everything else as before. */
function answers(given: Record<string, () => Response | Promise<Response>>) {
  const rest = globalThis.fetch;
  const asked: { what: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (url: string | Request, init: RequestInit = {}) => {
    const what = `${init.method ?? "GET"} ${typeof url === "string" ? url : url.url}`;
    if (!(what in given)) return rest(url, init);
    asked.push({ what, body: init.body ? JSON.parse(String(init.body)) : null });
    return given[what]();
  });
  return asked;
}
const refused = (message: string) => Response.json({ code: "refused", message }, { status: 400 });

// ---- moving to another database -----------------------------------------------------

const FOUND = { ok: true, kind: "postgresql", host: "new.example.test", holds: "nothing", statements: ['CREATE TABLE "askvault_store" ()'], certified: true };
const MOVED = { ...ADA, database: { kind: "postgresql", host: "new.example.test" } };
/** One line at a time, as the server sends them. */
function lines() {
  let to!: ReadableStreamDefaultController<Uint8Array>;
  const response = new Response(new ReadableStream<Uint8Array>({ start: (c) => void (to = c) }));
  return { response, say: (line: object) => to.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`)), end: () => to.close() };
}
async function lookAt(address = ADDRESS) {
  await press("Move to another", body());
  type(await until(() => $<HTMLTextAreaElement>(".settings-body .secret-box textarea")), address);
  await press("Check it", body());
}

test("it says which database is connected, by kind and host only", async () => {
  await show("Database");
  expect(body().textContent).toContain("Postgresdb.example.test");
});

test("moving shows what was found first, says how far it is, and starts again when all of it is over", async () => {
  const startAgain = vi.fn();
  await show("Database", { account: { startAgain } });
  const { response, say, end } = lines();
  const asked = answers({ "POST /api/me/database/check": () => Response.json(FOUND), "PUT /api/me/database": () => response });
  await lookAt();
  await until(() => $(".found-db")?.textContent?.includes("new.example.test"));
  expect(body().textContent).toContain('CREATE TABLE "askvault_store" ()'); // what will run
  expect(asked).toEqual([{ what: "POST /api/me/database/check", body: { address: ADDRESS } }]); // nothing is moved by looking

  await press("Copy everything and switch", body());
  await until(() => asked.length === 2);
  expect(asked[1]).toEqual({ what: "PUT /api/me/database", body: { address: ADDRESS, move: true } });
  say({ done: 20, total: 80 });
  await until(() => body().textContent!.includes("20 of 80 copied. Your old database stays connected until all of it is over."));
  say({ done: 80, total: 80 });
  await until(() => body().textContent!.includes("80 of 80 copied"));
  expect(startAgain).not.toHaveBeenCalled();
  say({ me: MOVED });
  end();
  await until(() => startAgain.mock.calls.length);
  expect(startAgain).toHaveBeenCalledOnce();
});

test.each<[string, (l: ReturnType<typeof lines>) => void, RegExp]>([
  ["the connection breaks off", (l) => l.end(), /^Moving stopped halfway\. Your old database is still connected, with everything in it\./],
  ["the server says why", (l) => (l.say({ problem: { code: "database", message: "The new database is full." } }), l.end()), /^The new database is full\.$/],
])("moving that stops because %s is no move, and can be tried again", async (_, stop, words) => {
  const startAgain = vi.fn();
  await show("Database", { account: { startAgain } });
  const l = lines();
  answers({ "POST /api/me/database/check": () => Response.json(FOUND), "PUT /api/me/database": () => l.response });
  await lookAt();
  await press("Copy everything and switch", body());
  l.say({ done: 20, total: 80 });
  stop(l);
  expect((await until(() => $(".settings-body [role=alert]"))).textContent).toMatch(words);
  expect(startAgain).not.toHaveBeenCalled();
  await until(() => control("Copy everything and switch", body()));
});

test("an address that doesn't work changes nothing, and says why", async () => {
  await show("Database");
  const asked = answers({ "POST /api/me/database/check": () => Response.json({ ok: false, message: "The password isn’t right." }) });
  await lookAt();
  expect((await until(() => $(".settings-body [role=alert]"))).textContent).toBe("The password isn’t right.");
  expect(control("Copy everything and switch")).toBeUndefined();
  expect(asked).toHaveLength(1);
});

test("a database with the data of another account needs a tick before it is erased", async () => {
  await show("Database");
  const asked = answers({ "POST /api/me/database/check": () => Response.json({ ...FOUND, holds: "other", statements: [] }), "PUT /api/me/database": () => refused("Made up.") });
  await lookAt();
  await until(() => body().textContent!.includes("holds the askvault data of another account"));
  expect(control("Copy everything and switch", body())).toBeUndefined(); // it can't be pressed
  $<HTMLInputElement>(".settings-body .check-line input")!.click();
  await press("Copy everything and switch", body());
  await until(() => asked.length === 2);
  expect(asked[1].body).toEqual({ address: ADDRESS, erase: true, move: true });
});

test("the address, which has a password in it, is kept nowhere in the browser", async () => {
  await show("Database");
  answers({ "POST /api/me/database/check": () => Response.json(FOUND), "PUT /api/me/database": () => Response.json({ me: MOVED }) });
  await lookAt();
  await press("Copy everything and switch", body());
  await pause();
  await allSaved();
  expect(JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + serverInUse().everything() + location.href).not.toContain("hidden-word");
});

// ---- letting go of it -----------------------------------------------------------------

/** Plays `startAgain`, which saves what is left before `first` runs. That it does is tested in ui-leaving.test.tsx. */
const saving = (again = () => {}) => vi.fn(async (first?: () => Promise<unknown>) => (await first?.(), again(), true));

test("disconnecting asks twice, and starts again without a database", async () => {
  const startAgain = saving();
  await show("Database", { account: { startAgain } });
  const asked = answers({ "DELETE /api/me/database": () => Response.json({ ...ADA, database: null }) });
  expect(body().textContent).toContain("Everything stays in your database.");
  await press("Disconnect", body());
  await pause();
  expect(asked).toHaveLength(0);
  await press("Disconnect it?", body());
  await until(() => startAgain.mock.calls.length);
  expect(asked).toEqual([{ what: "DELETE /api/me/database", body: null }]);
});

test("when disconnecting doesn't work it says so, and stays connected", async () => {
  const again = vi.fn();
  await show("Database", { account: { startAgain: saving(again) } });
  answers({ "DELETE /api/me/database": () => refused("Made up: not now.") });
  await press("Disconnect", body());
  await press("Disconnect it?", body());
  await until(() => result() === "Made up: not now.");
  expect(again).not.toHaveBeenCalled();
  // and what is written next is still saved
  await putChat(chat({ id: "after" }));
  await allSaved();
  expect(serverInUse().ids("chat")).toEqual(["after"]);
});

// ---- chats and reports as a file ----------------------------------------------------------

function choose(content: string) {
  const input = $<HTMLInputElement>(".settings-body input[type=file]")!;
  Object.defineProperty(input, "files", { value: [new File([content], "chats.json")], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

test("a file with everything can be taken to another account, and nothing in it is lost", async () => {
  await putChat(chat({ id: "c1", title: "Kitchen plans" }));
  await putReport(report({ id: "r1", title: "Pricing over time", state: "running" }));
  await show("Database");
  await press("Export", body());
  await until(() => result() === "Exported 1 chat and 1 report.");
  expect(files[0].name).toMatch(/^askvault-\d{4}-\d\d-\d\d\.json$/);
  const text = await files[0].blob.text();
  await closeApp();

  await startDesk(); // somebody else's, empty
  await show("Database");
  choose(text);
  await until(() => result() === "Imported 1 chat and 1 report.");
  expect((await listChats()).map((c) => c.title)).toEqual(["Kitchen plans"]);
  expect((await listReports()).map((r) => [r.title, r.state])).toEqual([["Pricing over time", "paused"]]);
  await until(() => $$(".sidebar .lib-title").some((t) => t.textContent === "Kitchen plans")); // it shows at once
  await allSaved();
  expect(serverInUse().ids("chat")).toEqual(["c1"]);
  choose(text);
  await until(() => result() === "Nothing to import. You already have everything in this file.");
});

test("an import isn't called done before all of it is saved", async () => {
  await show("Database");
  const server = serverInUse();
  server.slow = 40;
  choose(JSON.stringify({ chats: Array.from({ length: 30 }, (_, i) => chat({ id: `c${i}` })) }));
  await until(() => result()?.startsWith("Saving, "));
  expect(result()).toMatch(/^Saving, \d+ to go\. Keep this tab open\.$/);
  await until(() => result() === "Imported 30 chats.");
  expect(server.ids("chat")).toHaveLength(30);
});

test("an import that can't be saved says how much is left", async () => {
  await show("Database");
  serverInUse().problem = "database";
  choose(JSON.stringify({ chats: [chat({ id: "c1" }), chat({ id: "c2" })] }));
  await until(() => result()?.startsWith("2 of what"), 6000);
  expect(result()).toBe("2 of what you imported aren’t saved yet. Keep this tab open until they are.");
});

test("an older version in a file never replaces a newer one", async () => {
  await putChat(chat({ id: "c1", title: "Now", updatedAt: 500 }));
  await show("Database");
  choose(JSON.stringify({ chats: [chat({ id: "c1", title: "Then", updatedAt: 100 })] }));
  await until(() => result());
  expect((await listChats()).map((c) => c.title)).toEqual(["Now"]);
});

test("with nothing to export it says that the file is empty", async () => {
  await show("Database");
  await press("Export", body());
  await until(() => result() === "Exported an empty file, since there are no chats yet.");
});

test.each(["not a file of askvault", "[]", "null", '{"chats":"none"}', ""])("another file is refused in plain words and changes nothing: %j", async (content) => {
  await putChat(chat({ id: "c1" }));
  await show("Database");
  choose(content);
  await until(() => result());
  expect(result()).toMatch(/^That file couldn't be read\.|^Nothing/);
  expect(await listChats()).toHaveLength(1);
});

// ---- the saved copy of the notes --------------------------------------------------------------

const V = "this-vault";
const lock = () => new LockedItems(serverInUse().remote, "lock").save("key", JSON.stringify(locked));
async function openLock() {
  type(await until(() => $<HTMLTextAreaElement>(".settings-body textarea")), PASSPHRASE);
  await press("Open", $(".settings-body form")!);
  await until(() => control("Lock now"));
}

test("a fingerprint is set up with the passphrase, listed, and removed again", async () => {
  await lock();
  const device = fakePasskeys();
  await show("Passphrase", { vaultId: V, withLock: true });
  await openLock();
  await press("Set up", body());
  type(await until(() => $<HTMLTextAreaElement>(".settings-body form textarea")), "a wrong passphrase");
  await press("Go on", body());
  await until(() => result() === "That passphrase isn’t right.");
  expect(device.made).toEqual([]);
  type($<HTMLTextAreaElement>(".settings-body form textarea")!, PASSPHRASE);
  await press("Go on", body());
  await until(() => /opens askvault from now on\.$/.test(result()));
  expect($(".passkeys")!.textContent).toMatch(/, added \d+ \w+ \d{4}, used in this browser/);
  expect(control("Set up", body())).toBeUndefined();
  await press(/^Remove the passkey of/, body());
  await press("Remove it?", body());
  await until(() => !$(".passkeys"));
  expect(result()).toBe("Removed. It doesn’t open askvault any more.");
  await until(() => control("Set up", body()));
});

test("a browser that has no fingerprint reader says so instead of offering it", async () => {
  await lock();
  await show("Passphrase", { vaultId: V, withLock: true });
  await openLock();
  await until(() => body().textContent!.includes("This browser or computer can’t do it."));
  expect(control("Set up", body())).toBeUndefined();
});

test("whoever forgot the passphrase can choose a new one with a fingerprint", async () => {
  await lock();
  const device = fakePasskeys();
  await show("Passphrase", { vaultId: V, withLock: true });
  await openLock();
  await press("Change", body());
  await until(() => control("Change passphrase", body()) ?? $(".settings-body form"));
  expect(control(/^Forgot it\? Show with/, body())).toBeUndefined(); // there is none to show it with
  await press("Close", body());
  await press("Set up", body());
  type(await until(() => $<HTMLTextAreaElement>(".settings-body form textarea")), PASSPHRASE);
  await press("Go on", body());
  await until(() => $(".passkeys"));
  await press("Change", body());
  await press(/^Forgot it\? Show with .+ that it’s you$/, body());
  const fields = await until(() => ($$(".settings-body form textarea").length === 2 ? $$(".settings-body form textarea") : null));
  for (const field of fields) type(field, "another fine passphrase");
  const asked = device.asked;
  await press("Change passphrase", body());
  await until(() => result() === "Your passphrase is changed.");
  expect(device.asked).toBe(asked + 1);
  await press("Lock now", body());
  await until(() => $(".settings-body form") ?? null);
  type(await until(() => $<HTMLTextAreaElement>(".settings-body textarea")), "another fine passphrase");
  await press("Open", $(".settings-body form")!);
  await until(() => control("Lock now"));
});

test("starting over is only there right after signing in", async () => {
  await lock();
  await show("Passphrase", { vaultId: V, withLock: true });
  await until(() => control("Sign in again", body()));
  expect(control("Start over", body())).toBeUndefined();
  await closeApp();
  await show("Passphrase", { vaultId: V, withLock: true, account: { me: { ...ADA, person: { ...ADA.person!, signedInFor: 16 * 60_000 } } } });
  await until(() => control("Sign in again", body()));
  await closeApp();
  const onStartedOver = vi.fn();
  await show("Passphrase", { vaultId: V, withLock: true, account: { onStartedOver, me: { ...ADA, person: { ...ADA.person!, signedInFor: 60_000 } } } });
  await press("Start over", body());
  await press("Delete it all and start over?", body());
  await until(() => onStartedOver.mock.calls.length);
  expect(serverInUse().ids("lock")).toEqual([]);
});

test("nothing of the notes is saved without a yes, and what it means is said first", async () => {
  await lock();
  await show("Passphrase", { vaultId: V, withLock: true });
  await openLock();
  await until(() => /All \d+ notes are cut into chunks, locked with your passphrase here, and saved in your database\. No folder that is left out\./.test(body().textContent!));
  await pause();
  expect(serverInUse().ids("chunk")).toEqual([]);
  expect(control("Delete copy")).toBeUndefined();
});

test("a yes saves the copy and says how it is doing", async () => {
  await lock();
  saveSettings((now) => ({ excluded: { ...now.excluded, [V]: ["Health"] } }));
  await show("Passphrase", { vaultId: V, withLock: true });
  await press("Save a locked copy", body());
  await until(() => body().textContent!.includes("It is brought up to date once your passphrase is open and the notes are read."));
  expect(serverInUse().ids("chunk")).toEqual([]);
  await openLock();
  await until(() => /\d+ notes, compared with the folder just now\./.test(body().textContent!));
  const { source } = (await openCopy(serverInUse().remote, key, V))!;
  expect(source.files.length).toBeGreaterThan(5);
  expect(source.files.filter((f) => f.path.startsWith("Health/"))).toEqual([]);
  expect(serverInUse().everything()).not.toMatch(/Rye bread|Three easy runs/);
});

test("deleting the copy asks twice, takes it out of the database, and it doesn't come back", async () => {
  await lock();
  await show("Passphrase", { vaultId: V, withLock: true });
  await openLock();
  await press("Save a locked copy", body());
  await until(() => /compared with the folder just now/.test(body().textContent!));
  await press("Delete copy", body());
  await pause();
  expect(await savedCopies(serverInUse().remote)).toHaveLength(1);
  await press("Delete the copy?", body());
  await until(() => result() === "The saved copy is deleted.");
  expect(getSettings().copies).toEqual([]);
  await until(() => control("Save a locked copy", body()));
  await pause();
  await allSaved();
  expect(serverInUse().ids("chunk")).toEqual([]);
  expect(control("Delete copy")).toBeUndefined();
});

test("a note that is too large for the copy is named, and the others are in it", async () => {
  await lock();
  // hardly packs, and is over what one request can hold
  const pictures = Array.from({ length: 8 }, () => Buffer.from(crypto.getRandomValues(new Uint8Array(60_000))).toString("base64")).join("\n");
  await show("Passphrase", { vaultId: V, withLock: true, notes: { "Trips/Oslo.md": { date: "2026-05-01", text: "The zebra boat." }, "Trips/Pictures.md": { date: "2026-05-02", text: pictures } } });
  await openLock();
  const { remote } = serverInUse();
  const { save } = remote;
  remote.save = async (item) => (JSON.stringify(item.data).length > 300_000 ? Promise.reject(new ServerProblem("too-large", "Made up: too large.", 413)) : save(item));
  await press("Save a locked copy", body());
  await until(() => /1 note, compared with the folder just now\. 1 note is too large for it: Trips\/Pictures\.md\. It stays up to date/.test(body().textContent!));
  const { source } = (await openCopy(remote, key, V))!;
  expect(source.files.map((f) => f.path)).toEqual(["Trips/Oslo.md"]);
});

test("when the copy can't be saved, it says so instead of looking done", async () => {
  await lock();
  await show("Passphrase", { vaultId: V, withLock: true });
  await openLock();
  const { remote } = serverInUse();
  const { save } = remote;
  remote.save = async (item) => (item.kind === "chunk" ? Promise.reject(new Error("Your database is full.")) : save(item));
  await press("Save a locked copy", body());
  await until(() => body().textContent!.includes("It couldn’t be brought up to date. Your database is full. askvault tries again in a few minutes."));
});

test("a copy that couldn't be deleted isn't called deleted", async () => {
  await lock();
  await show("Passphrase", { vaultId: V, withLock: true });
  await openLock();
  await press("Save a locked copy", body());
  await until(() => /compared with the folder just now/.test(body().textContent!));
  const { remote } = serverInUse();
  const { save } = remote;
  remote.save = async (item) => (item.kind === "chunk" && item.data === null ? Promise.reject(new Error("Made up: not now.")) : save(item));
  await press("Delete copy", body());
  await press("Delete the copy?", body());
  await until(() => result() === "Made up: not now.");
  expect(control("Delete copy", body())).toBeTruthy();
});

test("without a server behind it there is nothing about a copy or a passphrase to press", async () => {
  await show("Database");
  expect(control("Save a locked copy")).toBeUndefined();
  expect(control("Delete copy")).toBeUndefined();
});

// ---- how many people use the site ----------------------------------------------------------------

const usage: Usage = { people: 1234, active: { today: 3, week: 21, month: 90 }, joined: [{ day: "2026-12-27", count: 0 }, { day: "2026-12-28", count: 4 }, { day: "2026-12-29", count: 1 }] };

test("whoever runs the site sees counts and nothing else", async () => {
  await show("Account", { account: { me: { ...ADA, owner: true } } });
  const asked = answers({ "GET /api/usage": () => Response.json(usage) });
  await press("People", $(".settings-nav")!);
  await until(() => $(".usage-facts"));
  expect($$(".usage-facts > div").map((d) => d.textContent)).toEqual(["accounts1,234", "here today3", "in 7 days21", "in 30 days90"]);
  expect($(".usage-bars figcaption")!.textContent).toBe("5 new accounts in 30 days");
  expect(asked).toHaveLength(1);
});

test("everybody else has no such section, and it is never asked for", async () => {
  const asked = answers({ "GET /api/usage": () => Response.json(usage) });
  await show("Account");
  expect(control("People", $(".settings-nav")!)).toBeUndefined();
  for (const name of ["Database", "Passphrase", "Advanced"]) if (control(name, $(".settings-nav")!)) await press(name, $(".settings-nav")!);
  expect(asked).toHaveLength(0);
});

test("counts that can't be loaded say so", async () => {
  await show("Account", { account: { me: { ...ADA, owner: true } } });
  answers({ "GET /api/usage": () => Response.json({ code: "failed", message: "Made up: not now." }, { status: 500 }) });
  await press("People", $(".settings-nav")!);
  await until(() => result() === "Made up: not now.");
  expect($(".usage-facts")).toBeNull();
});
