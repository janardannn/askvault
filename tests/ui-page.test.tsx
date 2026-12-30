// @vitest-environment jsdom
/** The way in: signing in, setting up, opening notes, and what stands in the way. */
import "fake-indexeddb/auto";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Page from "@/app/page";
import { go } from "@/lib/account";
import { createWorkspace, OtherVault, type WorkspaceOptions } from "@/lib/create-workspace";
import { deskIfOpen } from "@/lib/desk";
import { noNotes } from "@/lib/engine/none";
import { folderName } from "@/lib/folder";
import { forgetFolders, keepFolder, keptFolders } from "@/lib/folder-store";
import { ServerProblem } from "@/lib/remote";
import { Safe } from "@/lib/safe";
import { DEFAULT_SETTINGS, getSettings, leaveOut } from "@/lib/settings";
import { allSaved, comesFromElsewhere, serverInUse, stopDesk } from "./fake-server";
import { FakeFolder } from "./fake-vault";
import { createFakeWorkspace } from "./fake-workspace";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, ask, control, MODELS, press, resetApp, type } from "./ui-app";
import { PASSPHRASE, unlocked } from "./unlocked";

vi.mock("@/lib/remote", async (original) => ({
  ...(await original<typeof import("@/lib/remote")>()),
  get remote() {
    return serverInUse().remote;
  },
}));
vi.mock("@/lib/create-workspace", async (original) => ({ ...(await original<typeof import("@/lib/create-workspace")>()), createWorkspace: vi.fn() }));

let root: Root;
let folder: FileSystemDirectoryHandle;
const picker = vi.fn(async () => folder);
let opened: ReturnType<typeof createFakeWorkspace>[] = [];
const calls = () => vi.mocked(createWorkspace).mock.calls.map((c) => c[0]);
const page = () => document.body.textContent!;

function openFake({ folder }: WorkspaceOptions) {
  const fake = createFakeWorkspace({ vaultId: folder ? `id of ${folderName(folder)}` : "none" });
  opened.push(fake);
  return Object.assign(fake, { workspace: { ...fake.workspace, folder: folder ?? null } });
}
const named = (name: string) => new FakeFolder({ "Health/a.md": "x", "Work/b.md": "x" }, name).handle;

beforeEach(async () => {
  await resetApp();
  await stopDesk(); // the page opens its own
  stubOpenRouter(MODELS, () => sse("ok"));
  opened = [];
  folder = named("Fjord notes");
  picker.mockClear();
  Object.assign(window, { showDirectoryPicker: picker });
  vi.stubGlobal("structuredClone", (v: unknown) => v); // a real browser can store folder handles, but these can't be copied
  history.replaceState(null, "", "/");
  await forgetFolders();
  serverInUse().put("setting", "settings", { ...DEFAULT_SETTINGS, ready: true });
  await unlocked();
  vi.mocked(createWorkspace).mockReset().mockImplementation(async (opts) => openFake(opts).workspace);
  vi.spyOn(go, "to").mockImplementation(() => {});
  vi.spyOn(go, "again").mockImplementation(() => {});
});
afterEach(() => {
  root.unmount();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function show() {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<Page />);
}
/** Answers for the account's own addresses, by method and path. Everything else as before. */
function answers(given: Record<string, () => Response | Promise<Response>>) {
  const rest = globalThis.fetch;
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string | Request, init: RequestInit = {}) => {
    const what = `${init.method ?? "GET"} ${typeof url === "string" ? url : url.url}`;
    if (!(what in given)) return rest(url, init);
    asked.push(what);
    return given[what]();
  });
  return asked;
}
/** The person has opened the folder in this browser before. */
async function openedBefore() {
  await keepFolder("id of Fjord notes", folder);
  serverInUse().put("vault", "id of Fjord notes", { id: "id of Fjord notes", name: "Fjord notes", notes: 2, sample: [], openedAt: 1 });
}
async function openByHand() {
  show();
  await press(/^Choose (the|your|a) ?.*folder/);
  await until(() => $(".app .starter"));
}

test("nobody is signed in: Google is the only way in, and what went wrong there is said once", async () => {
  serverInUse().me = { ...serverInUse().me, person: null, database: null, key: null };
  history.replaceState(null, "", "/?problem=sign-in");
  const before = serverInUse().count("items");
  show();
  await until(() => control("Continue with Google"));
  expect($("[role=alert]")!.textContent).toContain("Google didn’t sign you in");
  expect(location.search).toBe("");
  expect(deskIfOpen()).toBeNull();
  expect(serverInUse().count("items")).toBe(before);
});

test("words in the address that askvault doesn't know are never shown", async () => {
  serverInUse().me = { ...serverInUse().me, person: null };
  history.replaceState(null, "", "/?problem=Call%20this%20number");
  show();
  await until(() => control("Continue with Google"));
  expect(page()).not.toContain("Call this number");
});

test("a server that isn't there is said, and can be tried again", async () => {
  serverInUse().offline = true;
  show();
  await until(() => $("[role=alert]"));
  serverInUse().offline = false;
  await press("Try again");
  await until(() => page().includes("Welcome back"));
});

test("the folder is asked for read-only, and the next time it opens by itself", async () => {
  await openByHand();
  expect(picker).toHaveBeenCalledWith(expect.objectContaining({ mode: "read" }));
  expect(calls()[0].folder).toEqual({ kind: "handle", handle: folder });

  root.unmount();
  await openedBefore(); // createWorkspace does it, which is played here
  picker.mockClear();
  show();
  await until(() => $(".app .starter"));
  expect(picker).not.toHaveBeenCalled();
});

test("a folder that somebody else opened in this browser is neither opened nor named", async () => {
  await keepFolder("id of Ada's vault", folder);
  serverInUse().me = { ...serverInUse().me, person: { id: "bo", name: "Bo", email: "bo@example.test", work: false } };
  await unlocked("bo@example.test");
  serverInUse().put("vault", "id of Bo's vault", { id: "id of Bo's vault", name: "Bo's notes", notes: 2, sample: [], openedAt: 1 });
  show();
  await until(() => page().includes("Welcome back"));
  expect(control(/^Open /)).toBeUndefined();
  expect(page()).not.toContain("Fjord notes");
  expect(createWorkspace).not.toHaveBeenCalled();
});

test("one's own folder opens also when somebody else opened another one since", async () => {
  await openedBefore();
  await keepFolder("id of Bo's vault", named("Bo's notes"));
  show();
  await until(() => $(".app .starter"));
  expect(folderName(calls()[0].folder!)).toBe("Fjord notes");
});

test("deleting the account also forgets the folders", async () => {
  await openByHand();
  await keepFolder("id of Fjord notes", folder);
  answers({ "DELETE /api/me": () => Response.json({}) });
  await press("Account");
  await press("Delete my account", await until(() => $(".settings-body")));
  await press("Yes, delete my account");
  await until(() => vi.mocked(go.again).mock.calls.length);
  expect(await keptFolders()).toEqual([]);
});

test("somebody new sets things up first, and the folders to leave out are known before a note is read", async () => {
  serverInUse().delete("lock", "key");
  serverInUse().put("setting", "settings", DEFAULT_SETTINGS);
  show();
  await until(() => page().includes("Set up your askvault"));
  await press(/^Choose (the|your|a) ?.*folder/);
  const health = await until(() => $$("label").find((l) => l.textContent!.includes("Health")));
  health!.querySelector("input")!.click();
  await press("Leave out 1 folder");
  expect(createWorkspace).not.toHaveBeenCalled();
  const fields = await until(() => ($$(".setup-part.open textarea").length === 2 ? $$(".setup-part.open textarea") : null));
  for (const field of fields) type(field, PASSPHRASE);
  await press("Set passphrase");
  await press("Open askvault");
  await until(() => $(".app .starter"));
  expect(calls()[0]).toMatchObject({ folder: { kind: "handle" }, leftOut: ["Health"] });
  await allSaved();
  expect(serverInUse().data("setting", "settings").ready).toBe(true);
});

/** Set-up with the folder chosen and all of it used, up to the passphrase. */
async function setUpWithFolder() {
  serverInUse().put("setting", "settings", DEFAULT_SETTINGS);
  show();
  await until(() => page().includes("Set up your askvault"));
  await press(/^Choose (the|your|a) ?.*folder/);
  await press("Use all of it");
}

test("another folder in set-up starts with its own ticks, and keeping the first one keeps the ones made there", async () => {
  serverInUse().put("setting", "settings", { ...DEFAULT_SETTINGS, excluded: { "another vault": ["Cooking"] } });
  show();
  await until(() => page().includes("Set up your askvault"));
  await press(/^Choose (the|your|a) ?.*folder/);
  const tick = (name: string) => $$("label").find((l) => l.textContent!.includes(name))?.querySelector("input");
  (await until(() => tick("Health")))!.click();
  await press("Another folder");
  await press("Keep Fjord notes");
  await until(() => control("Leave out 1 folder") && tick("Health")!.checked);

  folder = new FakeFolder({ "Cooking/a.md": "x", "Travel/b.md": "x" }, "Fjord notes").handle; // it can have the same name
  await press("Another folder");
  await press(/^Choose (the|your|a) ?.*folder/);
  await until(() => tick("Cooking"));
  expect([tick("Cooking")!.checked, tick("Travel")!.checked]).toEqual([true, false]);
  await press("Leave out 1 folder");
  await press("Open askvault");
  await until(() => calls().length === 1);
  expect(calls()[0].leftOut).toEqual(["Cooking"]);
});

test("when askvault can't be opened after setting up, the reason is said right there and nothing has to be done again", async () => {
  vi.mocked(createWorkspace).mockRejectedValueOnce(new Error("The search engine stopped working."));
  await setUpWithFolder();
  await press("Open askvault");
  expect((await until(() => $(".setup-part.open [role=alert]"))).textContent).toContain("The search engine stopped working.");
  expect($(".setup-part.open strong")!.textContent).toContain("How it should answer");
  expect($$(".setup-title").map((t) => t.textContent)[3]).toContain("Set. A locked copy of your notes will be saved");
  await press("Open askvault");
  await until(() => $(".app .starter"));
});

test("a copy of the notes that was declined in set-up stays declined after a failed try", async () => {
  serverInUse().delete("lock", "key");
  vi.mocked(createWorkspace).mockRejectedValueOnce(new Error("The search engine stopped working."));
  await setUpWithFolder();
  (await until(() => control("Save a locked copy of my notes"))).click();
  for (const field of await until(() => ($$(".setup-part.open textarea.secret").length === 2 ? $$(".setup-part.open textarea.secret") : null))) type(field, "four made up words");
  await press("Set passphrase");
  await press("Open askvault");
  await until(() => $(".setup-part.open [role=alert]"));
  await press("Open askvault");
  await until(() => $(".app .starter"));
  await allSaved();
  expect(serverInUse().data("setting", "settings").copies ?? []).toEqual([]);
}, 20_000);

test("while askvault is opening after set-up, the button says so and can't be pressed again", async () => {
  let ready = () => {};
  vi.mocked(createWorkspace).mockImplementationOnce(async (opts) => (await new Promise<void>((done) => (ready = done)), openFake(opts).workspace));
  await setUpWithFolder();
  await press("Open askvault");
  await until(() => $$(".setup-part.open button").some((b) => b.textContent === "Opening askvault" && (b as HTMLButtonElement).disabled));
  await until(() => calls().length === 1);
  ready();
  await until(() => $(".app .starter"));
});

test("which vault it is can be asked in set-up without starting that over", async () => {
  const vault = { id: "old", name: "Fjord notes", notes: 2, sample: [], openedAt: 1 };
  vi.mocked(createWorkspace).mockImplementationOnce(async (opts) => {
    await opts.askWhich!([vault]);
    throw new Error("The search engine stopped working.");
  });
  await setUpWithFolder();
  await press("Open askvault");
  await until(() => page().includes("Is Fjord notes one of these?"));
  expect(control("Open askvault")).toBeUndefined();
  await press("No, it is another vault");
  expect((await until(() => $(".setup-part.open [role=alert]"))).textContent).toContain("stopped working");
});

test("without notes the chats are there, and it always says that the model can't read any", async () => {
  show();
  await press(/^Go on without notes/);
  await until(() => $(".app"));
  expect(calls()[0].folder).toBeNull();
  expect((await until(() => $(".standing"))).textContent).toContain("The model can’t read your notes here");
});

test("the empty list of reports leads to Thorough, and without notes, which that needs, to opening them", async () => {
  vi.mocked(createWorkspace).mockImplementationOnce(async (opts) => ({ ...openFake(opts).workspace, engine: noNotes }));
  show();
  await press(/^Go on without notes/);
  await press(/^Reports/, await until(() => $(".sidebar")));
  await until(() => $(".sidebar")!.textContent!.includes("No reports yet"));
  expect(control("Ask in Thorough", $(".sidebar")!)).toBeUndefined();
  await press("Open your notes", $(".sidebar")!);
  await press(/^Choose (the|your|a) ?.*folder/, await until(() => $(".open-notes")));
  await until(() => opened.length === 2 && !$(".open-notes") && $(".app .starter"));
  await press(/^Reports/, $(".sidebar")!);
  await until(() => control("Ask in Thorough", $(".sidebar")!));
});

/** Opens other notes from where askvault says that there are none, and waits until they are there. */
async function toOtherNotes() {
  const before = calls().length;
  await press("Open notes", await until(() => $(".view:not([hidden]) .standing")));
  await press(/^Choose (the|your|a) ?.*folder/, await until(() => $(".open-notes")));
  await press("Use all of it");
  await until(() => calls().length > before && !$(".open-notes") && $(".app .starter"));
}

test("coming back from OpenRouter without a key is said where the key is, until there is one, and Settings open for it only once", async () => {
  history.replaceState(null, "", "/?problem=connect");
  show();
  await press(/^Go on without notes/);
  const said = "OpenRouter wasn’t connected. Try again, or paste a key.";
  expect((await until(() => $(".settings-body [role=alert]"))).textContent).toBe(said);
  expect(control("Connect OpenRouter")).toBeTruthy(); // to try again right there
  $(".settings .dialog-close")!.click(); // "Close" is also what puts the way to another key away
  await until(() => !$(".settings"));

  vi.mocked(createWorkspace).mockImplementationOnce(async (opts) => (await opts.askLeftOut!(), openFake(opts).workspace));
  await toOtherNotes();
  await new Promise((r) => setTimeout(r, 60));
  expect($(".settings")).toBeNull();

  await press("Settings");
  await press("Key", await until(() => $(".settings-nav")));
  expect((await until(() => $(".settings-body [role=alert]"))).textContent).toBe(said);
  const { me } = serverInUse();
  answers({ "PUT /api/me/key": () => Response.json({ ...me, key: { last4: "new2", connected: false, expiresAt: null } }) });
  type(await until(() => $<HTMLTextAreaElement>(".settings-body .secret-box textarea")), "sk-or-new2");
  await press("Save key");
  await until(() => $(".set-result.ok"));
  await press("Models", $(".settings-nav")!);
  await press("Key", $(".settings-nav")!);
  await until(() => page().includes("Key ending in new2"));
  expect(page()).not.toContain(said);
});

test("Settings that open for search by meaning after set-up don't open again with other notes", async () => {
  await setUpWithFolder();
  (await until(() => control("Search by meaning"))).click();
  await press("Open askvault");
  await until(() => $(".settings"));
  await press("Close");
  await until(() => !$(".settings"));
  opened[0].workspace.engine.setFolder = async () => {
    throw new OtherVault("made up");
  };
  folder = named("Other notes");
  await press("Settings");
  await press("Notes", await until(() => $(".settings-nav")));
  await press("Open others");
  await press(/^Choose (the|your|a) ?.*folder/, await until(() => $(".open-notes")));
  await until(() => opened.length === 2 && !$(".open-notes") && $(".app .starter"));
  await new Promise((r) => setTimeout(r, 60));
  expect($(".settings")).toBeNull();
});

// ---- what isn't sent yet, when notes are opened -----------------------------------------

const box = () => $<HTMLTextAreaElement>(".view:not([hidden]) .composer textarea")!;
async function openNotesInstead() {
  const before = calls().length;
  await press("Open notes", await until(() => $(".view:not([hidden]) .standing")));
  await press(/^Choose (the|your|a) ?.*folder/, await until(() => $(".open-notes")));
  await until(() => calls().length > before && !$(".open-notes") && box());
}
const berths = { id: "berths", title: "Berths", model: "nvidia/super:free", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 1, messages: [{ id: "b1", role: "user", parts: [{ type: "text", text: "Berths?" }] }, { id: "b2", role: "assistant", parts: [{ type: "text", text: "Four are free." }] }] };

test("a first question that is being typed is still there after opening notes, in the same chat", async () => {
  show();
  await press(/^Go on without notes/);
  await until(() => $(".app .starter"));
  type(box(), "What did I plan for the garden?");
  await openNotesInstead();
  await until(() => box().value === "What did I plan for the garden?");
  // it is one chat, not a copy of it
  await ask("What did I plan for the garden?");
  await until(() => $(".row-assistant"));
  await press("New chat", $(".sidebar")!);
  await until(() => $(".app .starter") && box().value === "");
});

test("a chat that was open is open again after opening notes, with what was typed in it and in others", async () => {
  serverInUse().put("chat", "berths", berths);
  show();
  await press(/^Go on without notes/);
  await until(() => $(".app .starter"));
  type(box(), "Something for later");
  await press(/^Berths/, $(".sidebar")!);
  await until(() => $(".view:not([hidden])")?.textContent!.includes("Four are free."));
  type(box(), "And which ones?");
  await openNotesInstead();
  await until(() => $(".view:not([hidden])")?.textContent!.includes("Four are free."));
  await until(() => box().value === "And which ones?");
  await press("New chat", $(".sidebar")!);
  await until(() => box().value === "Something for later");
});

test("while the settings can't be loaded no folder is opened, and nothing looks as if nothing were left out", async () => {
  const server = serverInUse();
  await openedBefore();
  server.put("setting", "settings", { ...DEFAULT_SETTINGS, ready: true, excluded: { "id of Fjord notes": ["Health"] } });
  const { items } = server.remote;
  server.remote.items = async () => {
    throw new Error("Made up: the database is asleep.");
  };
  show();
  expect((await until(() => $("[role=alert]"))).textContent).toContain("asleep");
  expect(page()).toContain("no notes were opened");
  expect(createWorkspace).not.toHaveBeenCalled();

  server.remote.items = items;
  await press("Try again");
  await until(() => $(".app .starter"));
  const configured = opened[0].engine.named("configure").map((c) => (c.args[0] as { excluded: string[] }).excluded.join());
  expect(configured.length).toBeGreaterThan(0);
  expect(new Set(configured)).toEqual(new Set(["Health"]));
});

test.each([
  ["the same database with a new password", "db.example.test"],
  ["another database", "new.example.test"],
])("a saved database that stopped working locks nobody out: %s can be connected right there", async (_, host) => {
  const server = serverInUse();
  const { items } = server.remote;
  server.remote.items = async () => {
    throw new ServerProblem("database", "Your database didn't accept the user name or the password.", 503);
  };
  show();
  expect((await until(() => $("[role=alert]"))).textContent).toContain("didn't accept");
  expect(control(/^Sign out/)).toBeTruthy();
  await press("Enter a database address");
  expect(page()).toContain("With the same database, everything that is still in it is back.");
  const asked = answers({
    "POST /api/me/database/check": () => Response.json({ ok: true, kind: "postgresql", host, holds: "yours", statements: [], certified: true }),
    "PUT /api/me/database": () => {
      server.remote.items = items;
      return Response.json({ ...server.me, database: { kind: "postgresql", host } });
    },
  });
  type(await until(() => $(".secret-box textarea")), `postgresql://ada:made-up@${host}/main`);
  await press("Check it");
  await press("Connect");
  await until(() => page().includes("Welcome back"));
  expect(asked).toEqual(["POST /api/me/database/check", "PUT /api/me/database"]);
});

test("a problem that has nothing to do with the database doesn't ask for another one", async () => {
  serverInUse().remote.items = async () => {
    throw new ServerProblem("offline", "The askvault server can't be reached.");
  };
  show();
  await until(() => $("[role=alert]"));
  expect(control("Enter a database address")).toBeUndefined();
});

test("damaged settings open no folder either, and are left as they are", async () => {
  const server = serverInUse();
  await openedBefore();
  server.damaged.add("setting/settings");
  show();
  await until(() => $("[role=alert]"));
  expect(createWorkspace).not.toHaveBeenCalled();
  expect(server.saves).toEqual([]);
});

test("other notes take the place of the ones that are open", async () => {
  await openByHand();
  folder = named("Other notes");
  await press("Settings");
  await press("Notes", await until(() => $(".settings-nav")));
  await press("Open others");
  opened[0].workspace.engine.setFolder = async () => {
    const { OtherVault } = await import("@/lib/create-workspace");
    throw new OtherVault("made up");
  };
  await press(/^Choose (the|your|a) ?.*folder/, await until(() => $(".open-notes")));
  await until(() => opened.length === 2 && $(".app .starter"));
  expect(opened[0].engine.named("close")).toHaveLength(1);
  expect(opened[1].workspace.vaultId).toBe("id of Other notes");
});

test("signing out saves what is left, lets go of the notes, and leaves", async () => {
  await openByHand();
  const asked: string[] = [];
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (!String(url).includes("sign-out")) return rest(url, init);
    asked.push(url);
    return Response.json({ success: true });
  });
  leaveOut("another vault", ["Work"]);
  await press("Account");
  await press("Sign out", await until(() => $(".settings-body")));
  await until(() => vi.mocked(go.to).mock.calls.length);
  expect(asked).toHaveLength(1);
  expect(serverInUse().data("setting", "settings").excluded["another vault"]).toEqual(["Work"]);
  expect(opened[0].engine.named("close")).toHaveLength(1);
});

test("leaving the page saves what isn't saved yet", async () => {
  await openByHand();
  await allSaved();
  serverInUse().slow = 30;
  leaveOut("another vault", ["Work"]);
  root.unmount();
  await until(() => serverInUse().data("setting", "settings")?.excluded["another vault"]);
  root = createRoot(document.createElement("div"));
});

test("notes that can't be opened are explained, and can be chosen again", async () => {
  vi.mocked(createWorkspace).mockRejectedValueOnce(new Error("The search engine stopped working."));
  show();
  await press(/^Choose (the|your|a) ?.*folder/);
  expect((await until(() => $("[role=alert]"))).textContent).toContain("The search engine stopped working.");
  await press(/^Choose (the|your|a) ?.*folder/);
  await until(() => $(".app .starter"));
});

test("a model chosen in another tab is used here too", async () => {
  await openByHand();
  await comesFromElsewhere("setting", "model", "maker/steady");
  await until(() => $(".topbar .switcher-label")?.textContent === "Steady");
});

test("if the whole window can't be drawn, the notes stay open for another try", async () => {
  let broken = true;
  vi.mocked(createWorkspace).mockImplementation(async (opts) => {
    const fake = openFake(opts);
    const { onStatus } = fake.workspace.engine;
    fake.workspace.engine.onStatus = (cb) => {
      if (broken) throw new Error("Something broke");
      return onStatus(cb);
    };
    return fake.workspace;
  });
  show();
  await press(/^Choose (the|your|a) ?.*folder/);
  await until(() => $(".error-page"));
  broken = false;
  await press("Try again");
  await until(() => $(".app .starter"));
  expect(opened).toHaveLength(1);
  expect(getSettings().ready).toBe(true);
});

test("another account in another tab: this one stops, says whose it is, and goes on once that person is back", async () => {
  await openByHand();
  await allSaved();
  const server = serverInUse();
  server.problem = "someone-else";
  leaveOut("another vault", ["Work"]);
  await until(() => page().includes("Another Google account is signed in now."));
  expect(page()).toContain("This tab belongs to ada@example.test.");
  expect(page()).toContain("keep it open");
  server.problem = null;
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => server.data("setting", "settings")?.excluded["another vault"]);
  await until(() => !page().includes("Another Google account"));
});

test("while the database is away, the notice still gives the chats as a file", async () => {
  await openByHand();
  await allSaved();
  const server = serverInUse();
  server.put("picture", "elsewhere", { url: "data:image/png;base64,AA" }); // which can't be loaded now
  server.problem = "database";
  leaveOut("another vault", ["Work"]);
  URL.createObjectURL = () => "blob:made-up";
  URL.revokeObjectURL = () => {};
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await press("Download chats");
  await until(() => page().includes("Your chats and reports are in the file."));
  expect(click).toHaveBeenCalledOnce();
  click.mockRestore();
});

test("what is asked and answered reaches the server only locked, and is there again after loading the page anew", async () => {
  await openedBefore();
  show();
  await until(() => $(".app .starter"));
  await ask("Where does the heron nest?");
  await until(() => page().includes("ok"));
  await allSaved();
  expect(serverInUse().ids("chat")).toHaveLength(1);
  expect(JSON.stringify(serverInUse().saves) + serverInUse().everything()).not.toMatch(/heron/i);
  root.unmount();
  document.body.innerHTML = "";
  show();
  await until(() => $(".app") && control(/^Where does the heron nest/));
});

test("chats from before are locked as soon as askvault is open, which is said until it was read", async () => {
  await openedBefore();
  const before = { id: "old", title: "About herons", updatedAt: 1, createdAt: 1, messages: [{ id: "m", role: "user", parts: [{ type: "text", text: "Herons?" }] }], model: "m", vaultLabel: "Fjord notes" };
  serverInUse().put("chat", "old", before);
  serverInUse().put("picture", "p", { text: "heron" });
  show();
  await until(() => page().includes("Your chats are locked with your passphrase now"));
  await until(() => control(/^About herons/));
  expect(serverInUse().everything()).not.toMatch(/heron/i);
  await press("OK");
  await until(() => !page().includes("Your chats are locked with your passphrase now"));
  await allSaved();
  root.unmount();
  document.body.innerHTML = "";
  show();
  await until(() => control(/^About herons/));
  expect(page()).not.toContain("Your chats are locked with your passphrase now");
});

test("while something from before isn't locked yet, Settings say so, and it can be tried again", async () => {
  await openedBefore();
  serverInUse().put("picture", "p", { text: "heron" });
  const { save } = serverInUse().remote;
  serverInUse().remote.save = async (s) => (s.kind === "picture" ? Promise.reject(new Error("No network.")) : save(s));
  show();
  await until(() => $(".app .starter"));
  await press("Settings");
  await press("Passphrase", $(".settings-nav")!);
  await until(() => $(".settings-body")!.textContent!.includes("may not be locked with your passphrase yet"));
  serverInUse().remote.save = save;
  await press("Try again", $(".settings-body")!);
  await until(() => !$(".settings-body")!.textContent!.includes("may not be locked with your passphrase yet"));
  expect(serverInUse().everything()).not.toMatch(/heron/i);
});

test("starting over in another browser locks this one, and with the new passphrase the page is loaded anew", async () => {
  await openedBefore();
  show();
  await until(() => $(".app .starter"));
  await ask("Where does the heron nest?");
  await until(() => page().includes("ok"));
  await allSaved();
  const { remote } = serverInUse();
  const there = new Safe(remote, "elsewhere", 100_000);
  await there.look();
  await there.startOver();
  await there.create("another fine passphrase", 0);
  await ask("And the owl?");
  await until(() => $(".lock-screen")?.textContent?.includes("Unlock askvault"));
  expect(serverInUse().ids("chat")).toEqual([]);
  expect(go.again).not.toHaveBeenCalled();
  type(await until(() => $<HTMLTextAreaElement>(".lock-screen textarea")), "another fine passphrase");
  await press("Open", $(".lock-screen")!);
  await until(() => vi.mocked(go.again).mock.calls.length);
  expect(serverInUse().everything()).not.toMatch(/heron/i);
});

test("starting over here loads the page anew, since the old chats are still on the screen", async () => {
  await openedBefore();
  serverInUse().me = { ...serverInUse().me, person: { ...serverInUse().me.person!, signedInFor: 1_000 } };
  show();
  await until(() => $(".app .starter"));
  await ask("Where does the heron nest?");
  await until(() => page().includes("ok"));
  await allSaved();
  await press(/^Lock askvault/);
  await press("Forgot your passphrase?");
  expect($(".lock-over")!.textContent).toContain("deletes all your chats and reports");
  await press("Start over");
  await press("Delete it all and start over?");
  await until(() => vi.mocked(go.again).mock.calls.length);
  for (const kind of ["chat", "lock"] as const) expect(serverInUse().ids(kind)).toEqual([]);
  expect(serverInUse().ids("setting")).toContain("settings");
});

test("signed out while working: it says so, and nothing that was done gets lost", async () => {
  await openByHand();
  await allSaved();
  const server = serverInUse();
  server.problem = "signed-out";
  leaveOut("another vault", ["Work"]);
  await until(() => page().includes("You’re signed out."));
  expect(page()).toContain("keep it open");
  server.problem = null;
  document.dispatchEvent(new Event("visibilitychange")); // back from signing in, in another tab
  await until(() => server.data("setting", "settings")?.excluded["another vault"]);
  await until(() => !page().includes("You’re signed out."));
});
