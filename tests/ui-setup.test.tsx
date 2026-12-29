// @vitest-environment jsdom
/** Signing in and "Set up your askvault". */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SetUp, type SetUpProps } from "@/app/components/gate/SetUp";
import { SignIn } from "@/app/components/gate/SignIn";
import type { DatabaseCheck, Me } from "@/lib/api";
import type { ChosenFolder } from "@/lib/look-into";
import { getSettings } from "@/lib/settings";
import { MemoryProvider } from "@/app/components/memory/MemoryProvider";
import { FakeRemote } from "./fake-remote";
import { startDesk } from "./fake-server";
import { $, control, press, type } from "./ui-app";
import { until } from "./helpers";

const nobody: Me = { missing: [], open: true, person: { id: "ingrid", name: "Ingrid Solberg", email: "ingrid@example.org", work: false }, database: null, key: null, offers: ["postgresql", "sqlite"], owner: false };
const withDatabase: Me = { ...nobody, database: { kind: "postgresql", host: "db.example.org" } };
const ready: Me = { ...withDatabase, key: { last4: "9f2c", connected: false, expiresAt: null } };
const folder: ChosenFolder = { name: "Fjord", notes: 12, leftOut: [], folders: [{ path: "Journal", notes: 8 }, { path: "Private", notes: 4 }] };
const ADDRESS = "postgresql://ingrid:a-made-up-word@db.example.org/askvault";

let remote: FakeRemote;
let root: Root;
let asked: { path: string; method: string; body: any }[];
let answers: Record<string, () => Response>;
const json = (value: unknown, status = 200) => () => new Response(JSON.stringify(value), { status });

beforeEach(async () => {
  await startDesk();
  remote = new FakeRemote();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  asked = [];
  answers = {};
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    asked.push({ path, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null });
    const answer = answers[`${init.method ?? "GET"} ${path}`];
    if (!answer) throw new TypeError("no network");
    return answer();
  });
  document.body.innerHTML = "<div id=root></div>";
  root = createRoot($("#root")!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const show = (node: React.ReactNode) => act(async () => root.render(node));
async function setUp(props: Partial<SetUpProps> = {}) {
  const told = { onMe: vi.fn(), onSignOut: vi.fn(), onFolder: vi.fn(async () => {}), onLeaveOut: vi.fn(), onPref: vi.fn(), onDone: vi.fn() };
  const all = { me: nobody, folder: null, pref: "auto:free", busy: false, ...told, ...props } as SetUpProps;
  const drawn = (more: Partial<SetUpProps> = {}) => show(<MemoryProvider remote={remote} person="ingrid">{<SetUp {...all} {...more} />}</MemoryProvider>);
  await drawn();
  return { ...told, again: drawn };
}
const openStep = () => $(".setup-part.open strong")!.textContent;
const page = () => document.body.textContent!;
const $$steps = () => [...document.querySelectorAll<HTMLButtonElement>(".setup-title")];
async function givePassphrase() {
  const fields = await until(() => {
    const all = [...document.querySelectorAll<HTMLTextAreaElement>(".setup-part.open textarea")];
    return all.length === 2 ? all : null;
  });
  await act(async () => fields.forEach((f) => type(f, "a fine passphrase")));
  await act(async () => fields[0].form!.requestSubmit());
}

test("signing in goes to Google, and a shared computer is remembered for it", async () => {
  answers["POST /api/auth/sign-in/social"] = json({ url: "https://accounts.google.com/o/oauth2/auth?x=1" });
  const go = vi.fn();
  await show(<SignIn open go={go} />);
  await act(async () => $<HTMLInputElement>("input[type=checkbox]")!.click());
  expect(document.cookie).not.toContain("askvault.short");
  await act(() => press("Continue with Google"));
  await until(() => go.mock.calls.length);
  expect(go).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/auth?x=1");
  expect(asked[0].body).toMatchObject({ provider: "google" });
  expect(document.cookie).toContain("askvault.short=1");
});

test("a sign-in that can't start says so, and can be tried again", async () => {
  await show(<SignIn open go={() => {}} />);
  await act(() => press("Continue with Google"));
  await until(() => $("[role=alert]"));
  expect($("[role=alert]")!.textContent).toContain("can't be reached");
  expect(control("Continue with Google")).toBeTruthy();
});

test("nothing after a needed step can be opened before it is done", async () => {
  await setUp();
  expect(openStep()).toContain("Your database");
  const titles = [...document.querySelectorAll<HTMLButtonElement>(".setup-title")];
  expect(titles.map((b) => b.disabled)).toEqual([false, true, true, true, true]);
});

test("a database is only connected after its owner has seen what will be added", async () => {
  const { onMe } = await setUp();
  const found: DatabaseCheck = { ok: true, kind: "postgresql", host: "db.example.org", holds: "nothing", statements: ['CREATE TABLE "askvault_store" (…)'], certified: true };
  answers["POST /api/me/database/check"] = json(found);
  answers["PUT /api/me/database"] = json(withDatabase);
  const field = $<HTMLTextAreaElement>(".secret-box textarea")!;
  expect(field.className).toContain("secret");
  expect(field.autocomplete).toBe("off");
  await act(async () => type(field, ` ${ADDRESS}\n`));
  await act(() => press("Check it"));
  await until(() => control("Add the table and connect"));
  expect(page()).toContain("CREATE TABLE");
  expect(page()).not.toContain("a-made-up-word");
  expect(onMe).not.toHaveBeenCalled();
  await act(() => press("Add the table and connect"));
  await until(() => onMe.mock.calls.length);
  expect(asked.map((a) => [a.method, a.path, a.body.address])).toEqual([
    ["POST", "/api/me/database/check", ADDRESS],
    ["PUT", "/api/me/database", ADDRESS],
  ]);
  expect(asked[1].body.erase).toBeUndefined();
});

test("another account's data is only erased after a tick", async () => {
  await setUp();
  answers["POST /api/me/database/check"] = json({ ok: true, kind: "sqlite", host: "x.turso.io", holds: "other", statements: [], certified: true });
  answers["PUT /api/me/database"] = json(withDatabase);
  await act(async () => type($<HTMLTextAreaElement>(".secret-box textarea")!, "libsql://x.turso.io?authToken=made-up"));
  await act(() => press("Check it"));
  await until(() => $(".found-db"));
  expect(control("Erase and connect")).toBeFalsy(); // it can't be pressed
  await act(async () => $<HTMLInputElement>(".check-line input")!.click());
  await act(() => press("Erase and connect"));
  await until(() => asked.length === 2);
  expect(asked[1].body.erase).toBe(true);
});

test("an address that doesn't work says why, and stays to be corrected", async () => {
  await setUp();
  answers["POST /api/me/database/check"] = json({ ok: false, message: "The password isn't right." });
  await act(async () => type($<HTMLTextAreaElement>(".secret-box textarea")!, ADDRESS));
  await act(() => press("Check it"));
  await until(() => $("[role=alert]"));
  expect($("[role=alert]")!.textContent).toBe("The password isn't right.");
  expect($<HTMLTextAreaElement>(".secret-box textarea")!.value).toBe(ADDRESS);
});

test("a pasted key is saved on the server, and nothing of it stays on the page", async () => {
  const { onMe } = await setUp({ me: withDatabase });
  expect(openStep()).toContain("OpenRouter");
  answers["PUT /api/me/key"] = json(ready);
  const field = $<HTMLTextAreaElement>(".secret-box textarea")!;
  await act(async () => type(field, "sk-or-v1-made-up "));
  await act(() => press("Save key"));
  await until(() => onMe.mock.calls.length);
  expect(asked[0].body).toEqual({ key: "sk-or-v1-made-up" });
  expect(field.value).toBe("");
});

test("coming back from OpenRouter without a key says so", async () => {
  await setUp({ me: withDatabase, keyProblem: "OpenRouter didn't give askvault a key. Try again." });
  expect($("[role=alert]")!.textContent).toContain("didn't give askvault a key");
});

test("folders are asked about before the vault opens", async () => {
  const { onFolder, onLeaveOut, onDone, again } = await setUp({ me: ready });
  expect(openStep()).toContain("Your notes");
  const input = $<HTMLInputElement>("input[type=file]")!;
  const file = Object.assign(new File(["# Hi"], "Hi.md"), {});
  Object.defineProperty(file, "webkitRelativePath", { value: "Fjord/Journal/Hi.md" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  await until(() => onFolder.mock.calls.length);
  expect((onFolder.mock.calls as unknown[][])[0][0]).toMatchObject({ kind: "files", name: "Fjord", files: [{ path: "Journal/Hi.md" }] });
  await again({ folder });
  expect(openStep()).toContain("Your notes");
  await act(async () => $$labels("Private").click());
  await act(() => press("Leave out 1 folder"));
  expect(onLeaveOut).toHaveBeenCalledWith(["Private"]);
  await again({ folder: { ...folder, leftOut: ["Private"] } });
  await until(() => openStep()!.includes("Your passphrase"));
  expect(page()).toContain("Fjord, 12 notes, 1 folder left out");
  expect(page()).toContain("All 12 notes are cut into chunks, locked here, and saved in your database, without the folders you left out");
  expect(onDone).not.toHaveBeenCalled();
});
const $$labels = (text: string) => [...document.querySelectorAll<HTMLElement>("label")].find((l) => l.textContent!.includes(text))!.querySelector("input")!;

test("a folder without notes is refused with a reason", async () => {
  const { onFolder } = await setUp({ me: ready });
  const input = $<HTMLInputElement>("input[type=file]")!;
  const file = new File(["x"], "x.zip");
  Object.defineProperty(file, "webkitRelativePath", { value: "Downloads/x.zip" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  await until(() => $("[role=alert]"));
  expect($("[role=alert]")!.textContent).toContain("no notes in that folder");
  expect(onFolder).not.toHaveBeenCalled();
});

test("without notes it can be opened too, and choices are saved as they are made", async () => {
  const { onDone } = await setUp({ me: ready });
  await act(() => press("Skip for now"));
  await until(() => openStep()!.includes("Your passphrase"));
  expect(page()).not.toContain("Save a locked copy"); // there is nothing to copy
  expect(control("Skip for now")).toBeUndefined(); // askvault only opens with it
  expect($$steps().at(-1)!.disabled).toBe(true);
  await givePassphrase();
  await until(() => openStep()!.includes("How it should answer"));
  expect(page()).not.toContain("Search by meaning"); // there is nothing to search
  await act(async () => $$labels("High").click());
  expect(getSettings().effort).toBe("high");
  await act(() => press("Open askvault"));
  expect(onDone).toHaveBeenCalledWith({ meaning: false, copy: false });
});

test("before a passphrase is set, it says that a small model reads the chats, with a switch for it", async () => {
  await setUp({ me: ready, folder });
  await until(() => openStep()!.includes("Your passphrase"));
  expect(page()).toContain("With every answer, a small model reads your question, the answer and the notes that were opened for it, to learn from them, with your key.");
  expect(getSettings().memory.learn).toBe(true);
  await act(() => press("Learn from my chats"));
  expect(getSettings().memory.learn).toBe(false);
  await act(() => press("Learn from my chats"));
  expect(getSettings().memory).toMatchObject({ learn: true, since: expect.closeTo(Date.now(), -4) }); // and not from what was said before
});

test("search by meaning is asked for, never just switched on", async () => {
  const { onDone, again } = await setUp({ me: ready, folder });
  await again({});
  await givePassphrase();
  await until(() => openStep()!.includes("How it should answer"));
  await act(async () => $<HTMLElement>("[role=switch]")!.click());
  expect(getSettings().meaning.enabled).toBe(false);
  await act(() => press("Open askvault"));
  expect(onDone).toHaveBeenCalledWith({ meaning: true, copy: true });
});

test("a work account gets a word of warning", async () => {
  await setUp({ me: { ...nobody, person: { ...nobody.person!, work: true } } });
  expect($(".set-warning")!.textContent).toContain("work or school account");
});
