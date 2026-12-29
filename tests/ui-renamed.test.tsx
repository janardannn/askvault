// @vitest-environment jsdom
/** A vault that comes back under another name. Folders that were left out of it stay out from the first moment. */
import "fake-indexeddb/auto";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Page from "@/app/page";
import { createEngine } from "@/lib/engine/client";
import type { EngineConfig } from "@/lib/engine/protocol";
import { forgetFolders } from "@/lib/folder-store";
import { DEFAULT_SETTINGS, excludedIn, getSettings, meaningIsOn, saveSettings } from "@/lib/settings";
import { allSaved, serverInUse, stopDesk } from "./fake-server";
import { createFakeEngine } from "./fake-workspace";
import { FakeFolder } from "./fake-vault";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, MODELS, press, resetApp } from "./ui-app";
import { unlocked } from "./unlocked";

vi.mock("@/lib/engine/client", () => ({ createEngine: vi.fn() }));
vi.mock("@/lib/remote", async (original) => ({
  ...(await original<typeof import("@/lib/remote")>()),
  get remote() {
    return serverInUse().remote;
  },
}));

const vault = (name: string) => new FakeFolder({ "a.md": "x", "Health/b.md": "x" }, name).handle;
const leaveOut = (vaultId: string, folders: string[]) => saveSettings((now) => ({ excluded: { ...now.excluded, [vaultId]: folders } }));
const leftOut = (vaultId: string) => excludedIn(getSettings(), vaultId);
const CHOOSE = /^Choose (the|your|a) ?.*folder/;

let root: Root | null = null;
beforeEach(async () => {
  await resetApp();
  await stopDesk();
  await forgetFolders();
  serverInUse().put("setting", "settings", { ...DEFAULT_SETTINGS, ready: true });
  await unlocked();
  stubOpenRouter(MODELS, () => sse("ok"));
  vi.stubGlobal("structuredClone", (v: unknown) => v); // Chrome can save folder handles, but the fake ones can't be copied
});
afterEach(() => {
  root?.unmount();
  root = null;
  document.body.innerHTML = "";
});

test("a renamed vault starts with the folders that were left out of it, before anything is read", async () => {
  const configs: EngineConfig[] = [];
  let id = "";
  vi.mocked(createEngine).mockImplementation(async (_folder, vaultId) => {
    id = vaultId;
    const { engine } = createFakeEngine();
    const { configure } = engine;
    return { ...engine, configure: (c) => (configs.push(c), configure(c)) };
  });
  let folder = vault("Fjord notes");
  Object.assign(window, { showDirectoryPicker: async () => folder });
  const open = async () => {
    root = createRoot(document.body.appendChild(document.createElement("div")));
    root.render(<Page />);
    await press(CHOOSE);
  };
  await open();
  await press("Use all of it");
  await until(() => $(".app .starter"));
  leaveOut(id, ["Health"]);
  saveSettings({ meaning: { enabled: true, model: "baai/bge-m3", vaultId: id, providers: ["deepinfra"] } });
  await until(() => configs.at(-1)!.embedding);

  // Chrome can't find the old name any more, and with so few notes it can't be told for certain
  Object.assign(folder, { isSameEntry: async () => false, queryPermission: async () => "prompt" });
  folder = vault("Fjord notes 2027");
  await allSaved();
  root!.unmount();
  document.body.innerHTML = "";
  configs.length = 0;
  await open();
  await press(/^No, it is another vault/); // or somebody who isn't sure
  await press("Leave out 1 folder"); // ticked already
  await until(() => configs.length && $(".app .starter"));
  expect(configs.every((c) => c.excluded.join() === "Health" && c.embedding === null)).toBe(true);
  expect(meaningIsOn(getSettings(), id)).toBe(false);

  const notice = await until(() => $(".notice"));
  expect(notice.textContent).toContain("Health");
  await press("Change in Settings", notice);
  await until(() => $(".settings-body h3")?.textContent === "Notes");
  await press("Close");
  expect($(".notice")).toBeTruthy(); // only reading it puts it away
  await press("OK", notice);
  await until(() => !$(".notice"));

  root!.unmount();
  document.body.innerHTML = "";
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<Page />); // this folder may still be read, so it opens by itself
  await until(() => $(".app .starter"));
  expect($(".notice")).toBeNull();
  expect(leftOut(id)).toEqual(["Health"]);
});
