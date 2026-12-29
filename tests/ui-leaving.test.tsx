// @vitest-environment jsdom
/** Leaving askvault: signing out, letting go of the database, going to OpenRouter, closing the tab. Nothing that isn't saved gets lost without a yes. */
import "fake-indexeddb/auto";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Page from "@/app/page";
import { go } from "@/lib/account";
import { putChat } from "@/lib/chats";
import { createWorkspace } from "@/lib/create-workspace";
import { deskIfOpen } from "@/lib/desk";
import { DEFAULT_SETTINGS, saveSettings } from "@/lib/settings";
import { alsoUnsaved } from "@/lib/unsaved";
import { allSaved, serverInUse, stopDesk } from "./fake-server";
import { createFakeWorkspace } from "./fake-workspace";
import { sse, stubOpenRouter, until } from "./helpers";
import { chat } from "./storage-samples";
import { $, ask, control, MODELS, press, resetApp } from "./ui-app";
import { unlocked } from "./unlocked";

vi.mock("@/lib/remote", async (original) => ({
  ...(await original<typeof import("@/lib/remote")>()),
  get remote() {
    return serverInUse().remote;
  },
}));
vi.mock("@/lib/create-workspace", async (original) => ({ ...(await original<typeof import("@/lib/create-workspace")>()), createWorkspace: vi.fn() }));

let root: Root;
let fake: ReturnType<typeof createFakeWorkspace>;
let asked: string[];
let stops: (() => void)[] = [];
/** What the account's own addresses answer, by method and path. */
let given: Record<string, () => Response | Promise<Response>>;
const page = () => document.body.textContent!;
const question = () => $("[role=dialog][aria-label='Leave without saving?']");
const to = () => vi.mocked(go.to).mock.calls.map(([url]) => url);
const again = () => vi.mocked(go.again).mock.calls.length;
const pause = (ms = 80) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  await resetApp();
  await stopDesk(); // the page opens its own
  stubOpenRouter(MODELS, () => sse("Four are free."));
  asked = [];
  given = {
    "POST /api/auth/sign-out": () => Response.json({ success: true }),
    "DELETE /api/me/sessions": () => Response.json({}),
    "DELETE /api/me/database": () => Response.json({ ...serverInUse().me, database: null }),
  };
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string | Request, init: RequestInit = {}) => {
    const what = `${init.method ?? "GET"} ${typeof url === "string" ? url : url.url}`;
    if (!(what in given)) return rest(url, init);
    asked.push(what);
    return given[what]();
  });
  history.replaceState(null, "", "/");
  serverInUse().put("setting", "settings", { ...DEFAULT_SETTINGS, ready: true });
  await unlocked();
  fake = createFakeWorkspace({ vaultId: "none" });
  vi.mocked(createWorkspace).mockReset().mockResolvedValue(fake.workspace);
  vi.spyOn(go, "to").mockImplementation(() => {});
  vi.spyOn(go, "again").mockImplementation(() => {});
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<Page />);
  await press(/^Go on without notes/);
  await until(() => $(".app .starter"));
  await allSaved();
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  root.unmount();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

/** Two chats that the database doesn't take. */
async function leaveUnsaved() {
  serverInUse().problem = "no-database";
  await putChat(chat({ id: "dear" }));
  await putChat(chat({ id: "dearer" }));
  await until(() => deskIfOpen()!.unsaved().count === 2);
}
async function openSettings(section: string) {
  await press("Settings");
  await press(section, await until(() => $(".settings-nav")));
}
async function disconnect() {
  await openSettings("Database");
  await press("Disconnect", $(".settings-body")!);
  await press("Disconnect it?", $(".settings-body")!);
}
async function signOut() {
  await openSettings("Account");
  await press("Sign out", $(".settings-body")!);
}
async function toOpenRouter() {
  await openSettings("Key");
  await press("Replace");
  await press("Connect OpenRouter");
}

test("a sign-out that fails changes nothing: askvault stays open, and goes on saving", async () => {
  given["POST /api/auth/sign-out"] = () => {
    throw new TypeError("Failed to fetch");
  };
  await signOut();
  expect((await until(() => $(".settings-body [role=alert]"))).textContent).toContain("can't be reached");
  expect(to()).toEqual([]);
  expect(fake.engine.named("close")).toHaveLength(0);
  saveSettings({ effort: "high" });
  await press("Close");
  await ask("Which berths are free?");
  await until(() => page().includes("Four are free."));
  await allSaved();
  expect(serverInUse().data("setting", "settings").effort).toBe("high");
  expect(serverInUse().ids("chat")).toHaveLength(1);
});

test("signing out asks before anything unsaved is lost, and staying loses nothing", async () => {
  await leaveUnsaved();
  await signOut();
  const words = (await until(question)).textContent;
  expect(words).toContain("2 changes aren’t saved and will be lost if you go on.");
  expect(words).toContain("Made up: no-database.");
  await until(() => document.activeElement?.textContent === "Stay here");
  await press("Stay here");
  await until(() => !question());
  await pause();
  expect([asked, to(), fake.engine.named("close")]).toEqual([[], [], []]);

  serverInUse().problem = null;
  deskIfOpen()!.retry();
  await allSaved();
  expect(serverInUse().ids("chat").sort()).toEqual(["dear", "dearer"]);
  await press("Sign out", $(".settings-body")!);
  await until(() => to().length);
  expect(question()).toBeNull();
});

test("whoever wants to leave anyway can, and is asked only once", async () => {
  await leaveUnsaved();
  await signOut();
  await until(question);
  await press("Leave anyway");
  await until(() => to().length);
  expect([asked, to(), !!question()]).toEqual([["POST /api/auth/sign-out"], ["/"], false]);
  expect(fake.engine.named("close")).toHaveLength(1);
});

test("the question can be left with Escape, and has the chats as a file", async () => {
  const files: string[] = [];
  URL.createObjectURL = () => "blob:made-up";
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    files.push(this.download);
  });
  await leaveUnsaved();
  await signOut();
  await until(question);
  await press("Download chats", question()!);
  await until(() => files.length);
  expect(files[0]).toMatch(/^askvault-.*\.json$/);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await until(() => !question());
  expect($(".settings-body")).toBeTruthy(); // only the question closed
  expect(to()).toEqual([]);
});

test("when everything gets saved after all, it goes on by itself", async () => {
  await leaveUnsaved();
  await signOut();
  await until(question);
  serverInUse().problem = null;
  deskIfOpen()!.retry();
  await until(() => to().length);
  expect(serverInUse().ids("chat").sort()).toEqual(["dear", "dearer"]);
});

test("what doesn't go through the desk counts too, and gets a moment to be saved", async () => {
  let waiting = 1;
  stops.push(alsoUnsaved(() => waiting));
  let left: number | null = null;
  given["POST /api/auth/sign-out"] = () => ((left = waiting), Response.json({ success: true }));
  setTimeout(() => (waiting = 0), 300);
  await signOut();
  await until(() => to().length);
  expect(left).toBe(0);
});

test("what doesn't go through the desk is asked about too, once it had that moment", async () => {
  let waiting = 1;
  stops.push(alsoUnsaved(() => waiting));
  await signOut();
  expect((await until(question)).textContent).toContain("1 change isn’t saved and will be lost if you go on.");
  expect(asked).toEqual([]);
  waiting = 0; // it got through after all
  await until(() => to().length);
});

test("signing out everywhere saves first, while this browser may still do that", async () => {
  serverInUse().slow = 60;
  let had: string[] | null = null;
  given["DELETE /api/me/sessions"] = () => {
    had = serverInUse().ids("chat");
    serverInUse().problem = "signed-out";
    return Response.json({});
  };
  await openSettings("Account");
  void putChat(chat({ id: "just-now" }));
  await press("Sign out everywhere", $(".settings-body")!);
  await press("Sign out everywhere?", $(".settings-body")!);
  await until(() => to().length);
  expect(had).toEqual(["just-now"]);
  expect(question()).toBeNull();
});

test("what is still being saved gets into the database before it is disconnected", async () => {
  serverInUse().slow = 60;
  let had: string[] | null = null;
  given["DELETE /api/me/database"] = () => {
    had = serverInUse().ids("chat");
    serverInUse().problem = "no-database";
    return Response.json({ ...serverInUse().me, database: null });
  };
  void putChat(chat({ id: "just-now" }));
  await disconnect();
  await until(again);
  expect(had).toEqual(["just-now"]);
  expect(question()).toBeNull();
});

test("a database that is gone for good is disconnected after a yes, and not before", async () => {
  await leaveUnsaved();
  await disconnect();
  await until(question);
  await press("Stay here");
  await pause();
  expect([asked, again()]).toEqual([[], 0]);
  await press("Disconnect", $(".settings-body")!);
  await press("Disconnect it?", $(".settings-body")!);
  await until(question);
  await press("Leave anyway");
  await until(again);
  await pause();
  expect([asked, !!question()]).toEqual([["DELETE /api/me/database"], false]);
});

test("disconnecting that fails after a yes lets everything go on, and the next time is asked about again", async () => {
  given["DELETE /api/me/database"] = () => Response.json({ code: "refused", message: "Made up: not now." }, { status: 400 });
  await leaveUnsaved();
  await disconnect();
  await until(question);
  await press("Leave anyway");
  await until(() => $(".settings-body")!.textContent!.includes("Made up: not now."));
  expect([again(), closing()]).toEqual([0, true]);
  serverInUse().problem = null;
  deskIfOpen()!.retry();
  await allSaved();
  expect(serverInUse().ids("chat")).toHaveLength(2);
});

test("on the way to OpenRouter it is asked as well, and staying leaves the button as it was", async () => {
  await leaveUnsaved();
  await toOpenRouter();
  await until(question);
  await press("Stay here");
  await until(() => control("Connect OpenRouter"));
  expect(to()).toEqual([]);
  await press("Connect OpenRouter");
  await until(question);
  await press("Leave anyway");
  await until(() => to().length);
  expect(to()).toEqual(["/api/connect/openrouter"]);
});

/** Closes or reloads the tab. True when the browser asks first. */
function closing() {
  const e = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

test("closing the tab asks only while something isn't saved, and not once the person said yes", async () => {
  expect(closing()).toBe(false);
  await leaveUnsaved();
  expect(closing()).toBe(true);
  serverInUse().problem = null;
  deskIfOpen()!.retry();
  await allSaved();
  expect(closing()).toBe(false);

  await putChat(chat({ id: "third" }));
  await allSaved();
  await leaveUnsaved();
  await signOut();
  await until(question);
  expect(closing()).toBe(true);
  let when: boolean | null = null;
  vi.mocked(go.to).mockImplementation(() => void (when = closing()));
  await press("Leave anyway");
  await until(() => when !== null);
  expect(when).toBe(false);
});
