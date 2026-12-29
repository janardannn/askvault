// @vitest-environment jsdom
/** Notes that are added after setting up: which folders to leave out is asked before any note is read, with the real parts behind the page. */
import "fake-indexeddb/auto";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Page from "@/app/page";
import type { FolderSource } from "@/lib/folder";
import { forgetFolders } from "@/lib/folder-store";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { fakeLocks } from "./engine-fakes";
import { engineHere } from "./engine-here";
import { allSaved, serverInUse, stopDesk } from "./fake-server";
import { FakeFolder } from "./fake-vault";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, control, MODELS, press, resetApp } from "./ui-app";
import { unlocked } from "./unlocked";

vi.mock("@/lib/remote", async (original) => ({
  ...(await original<typeof import("@/lib/remote")>()),
  get remote() {
    return serverInUse().remote;
  },
}));
vi.mock("@/lib/engine/client", async (original) => ({ ...(await original<typeof import("@/lib/engine/client")>()), createEngine: vi.fn((source: FolderSource) => engineHere(source)) }));

let root: Root;
let folder: FakeFolder;
const page = () => document.body.textContent!;
const tick = (name: string) => $$(".check-list label").find((l) => l.textContent!.includes(name))?.querySelector("input");
const leftOut = () => Object.values(serverInUse().data("setting", "settings").excluded ?? {});

beforeEach(async () => {
  await resetApp();
  await stopDesk(); // the page opens its own
  stubOpenRouter(MODELS, () => sse("ok"));
  Object.defineProperty(navigator, "locks", { value: fakeLocks(), configurable: true });
  folder = new FakeFolder({ "Work/Plan.md": "The zebra boat sails.", "Health/Doctor.md": "The giraffe pills are blue." }, "Fjord notes");
  Object.assign(window, { showDirectoryPicker: async () => folder.handle });
  vi.stubGlobal("structuredClone", (v: unknown) => v); // a real browser can store folder handles, but these can't be copied
  await forgetFolders();
  serverInUse().put("setting", "settings", { ...DEFAULT_SETTINGS, ready: true });
  await unlocked();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<Page />);
  await press(/^Go on without notes/);
  await press("Open notes", await until(() => $(".standing")));
  await press("Choose the folder", await until(() => $(".open-notes")));
  await until(() => page().includes("Before anything in Fjord notes is read"));
});
afterEach(() => {
  root.unmount();
  document.body.innerHTML = "";
  Reflect.deleteProperty(window, "showDirectoryPicker");
  vi.unstubAllGlobals();
});

test("nothing is read before there is an answer, and then nothing in the folders that were ticked", async () => {
  expect(folder.reads).toBe(0);
  expect(serverInUse().ids("vault")).toEqual([]);
  (await until(() => tick("Health")))!.click();
  await press("Leave out 1 folder");
  await until(() => $(".topbar")?.textContent!.includes("1 note"));
  expect(folder.reads).toBe(1);
  await allSaved();
  expect(leftOut()).toEqual([["Health"]]);
});

test("whoever chose the wrong folder can go back, and nothing of it was saved", async () => {
  await press("Back");
  await until(() => page().includes("Welcome back"));
  expect($("[role=alert]")).toBeNull();
  await allSaved();
  expect([folder.reads, serverInUse().ids("vault"), leftOut()]).toEqual([0, [], []]);
  // another one is asked about in the same way, unless there is nothing to tick
  folder = new FakeFolder({ "One.md": "x", "Two.md": "x" }, "Loose notes");
  await press("Choose the folder");
  await until(() => $(".topbar")?.textContent!.includes("2 notes"));
  expect(control("Use all of it")).toBeUndefined();
});

test("a new folder that can't be read isn't opened without the question, but says why", async () => {
  await press("Back");
  await until(() => page().includes("Welcome back"));
  folder = new FakeFolder({ "Diary/One.md": "x" }, "Away");
  folder.revoked = true;
  await press("Choose the folder");
  await until(() => $("[role=alert]")?.textContent!.includes("couldn’t be opened"));
  await allSaved();
  expect([$(".topbar"), serverInUse().ids("vault")]).toEqual([null, []]);
});
