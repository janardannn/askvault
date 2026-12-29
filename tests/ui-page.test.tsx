// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Page from "@/app/page";
import { createWorkspace } from "@/lib/create-workspace";
import { deskIfOpen } from "@/lib/desk";
import { DEFAULT_SETTINGS, getSettings, leaveOut } from "@/lib/settings";
import { loadVaultHandle } from "@/lib/store";
import { allSaved, comesFromElsewhere, serverInUse, stopDesk } from "./fake-server";
import { createFakeWorkspace } from "./fake-workspace";
import { FakeFolder } from "./fake-vault";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, control, MODELS, press, resetApp, type } from "./ui-app";

vi.mock("@/lib/remote", async (original) => ({
  ...(await original<typeof import("@/lib/remote")>()),
  get remote() {
    return serverInUse().remote;
  },
}));
vi.mock("@/lib/create-workspace", () => ({ createWorkspace: vi.fn() }));
// folder handles can only be stored by a real browser
vi.mock("@/lib/store", async (original) => ({
  ...(await original<typeof import("@/lib/store")>()),
  saveVaultHandle: vi.fn(async () => {}),
  loadVaultHandle: vi.fn(async () => null),
  rememberVault: vi.fn(async (h: FileSystemDirectoryHandle) => `id of ${h.name}`),
}));

let root: Root;
let folder: FileSystemDirectoryHandle;
const picker = vi.fn(async () => folder);
let opened: ReturnType<typeof createFakeWorkspace>[] = [];

const named = (name: string) => new FakeFolder({}, name).handle;

beforeEach(async () => {
  await resetApp();
  stubOpenRouter(MODELS, () => sse("ok"));
  opened = [];
  folder = named("Fjord notes");
  picker.mockClear();
  Object.assign(window, { showDirectoryPicker: picker });
  vi.mocked(loadVaultHandle).mockResolvedValue(folder);
  vi.mocked(createWorkspace).mockReset().mockImplementation(async ({ vaultId }) => {
    const fake = createFakeWorkspace({ vaultId });
    opened.push(fake);
    return fake.workspace;
  });
});
afterEach(() => {
  root.unmount();
  document.body.innerHTML = "";
});

function show() {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<Page />);
}
async function setUp() {
  type(await until(() => $("input[autocomplete=off]")), "sk-or-test");
  await press("Choose vault folder and continue");
}

test("setting up asks for the folder read-only, then opens it", async () => {
  show();
  await setUp();
  await until(() => $(".app .starter"));
  expect(picker).toHaveBeenCalledWith(expect.objectContaining({ mode: "read" }));
  expect(vi.mocked(createWorkspace).mock.calls[0][0]).toMatchObject({ vaultId: "id of Fjord notes", vaultLabel: "Fjord notes" });
});

const withoutDesk = async (prepare: (server: ReturnType<typeof serverInUse>) => void) => {
  const server = serverInUse();
  await stopDesk();
  prepare(server);
  show();
  return server;
};

test("while the settings can't be loaded no folder is opened, and nothing looks as if nothing were left out", async () => {
  const server = await withoutDesk((server) => {
    server.put("setting", "settings", { ...DEFAULT_SETTINGS, excluded: { "id of Fjord notes": ["Health"] } });
    server.offline = true;
  });
  expect((await until(() => $(".error"))).textContent).toContain("can't be reached");
  expect(document.body.textContent).toContain("no folder was opened");
  expect($("input")).toBeNull();
  expect(deskIfOpen()).toBeNull();
  expect(getSettings().excluded).not.toBe(DEFAULT_SETTINGS.excluded);
  expect(createWorkspace).not.toHaveBeenCalled();

  server.offline = false;
  await press("Try again");
  await setUp();
  await until(() => $(".app .starter"));
  expect(opened[0].engine.named("configure").map((c) => (c.args[0] as { excluded: string[] }).excluded)).toEqual(expect.arrayContaining([["Health"]]));
  expect(opened[0].engine.named("configure").every((c) => (c.args[0] as { excluded: string[] }).excluded.join() === "Health")).toBe(true);
});

test("damaged settings open no folder either, and are left as they are", async () => {
  const server = await withoutDesk((server) => {
    server.put("setting", "settings", { excluded: { a: ["Health"] } });
    server.damaged.add("setting/settings");
  });
  await until(() => $(".error"));
  expect($("input")).toBeNull();
  expect(createWorkspace).not.toHaveBeenCalled();
  expect(server.saves).toEqual([]);
});

test("locking lets go of the vault, and so does changing it", async () => {
  show();
  await setUp();
  await until(() => $(".app .starter"));

  folder = named("Other notes");
  await press("Settings");
  await press("Vault", await until(() => $(".settings-nav")));
  await press("Change folder");
  await until(() => opened.length === 2 && $(".app .starter"));
  expect(opened[0].engine.named("close")).toHaveLength(1);
  expect(opened[1].workspace.vaultId).toBe("id of Other notes");

  await press("Lock");
  await until(() => $("input[autocomplete=off]"));
  await until(() => opened[1].engine.named("close").length === 1);
  expect($(".app")).toBeNull();
});

test("removing the key closes the vault and asks for one again", async () => {
  show();
  await setUp();
  await until(() => $(".app .starter"));
  await press("Settings");
  await press("Reset", await until(() => $(".settings-nav")));
  await press("Remove key");
  expect($(".app")).not.toBeNull();
  await press("Yes, remove it");
  expect((await until(() => $<HTMLInputElement>("input[autocomplete=off]"))).value).toBe("");
  await until(() => opened[0].engine.named("close").length === 1);
});

test("leaving the page saves what isn't saved yet", async () => {
  show();
  await setUp();
  await until(() => $(".app .starter"));
  await allSaved();
  serverInUse().slow = 30;
  leaveOut("another vault", ["Work"]);
  root.unmount();
  await until(() => serverInUse().data("setting", "settings")?.excluded["another vault"]);
  root = createRoot(document.createElement("div"));
});

test("a vault that can't be opened is explained, and can be chosen again", async () => {
  vi.mocked(createWorkspace).mockRejectedValueOnce(new Error("The search engine stopped working."));
  show();
  await setUp();
  expect((await until(() => $(".error"))).textContent).toContain("The search engine stopped working.");
  await press("Choose vault folder");
  await until(() => $(".app .starter"));
});

test("a model chosen in another tab is used here too", async () => {
  show();
  await setUp();
  await until(() => $(".app .starter"));
  await comesFromElsewhere("setting", "model", "maker/steady");
  await until(() => $(".topbar .switcher-label")?.textContent === "Steady");
});

test("if the whole window can't be drawn, the vault stays open for another try", async () => {
  let broken = true;
  vi.mocked(createWorkspace).mockImplementation(async ({ vaultId }) => {
    const fake = createFakeWorkspace({ vaultId });
    opened.push(fake);
    const { onStatus } = fake.workspace.engine;
    fake.workspace.engine.onStatus = (cb) => {
      if (broken) throw new Error("Something broke");
      return onStatus(cb);
    };
    return fake.workspace;
  });
  show();
  await setUp();
  await until(() => $(".error-page"));
  broken = false;
  await press("Try again");
  await until(() => $(".app .starter"));
  expect(opened).toHaveLength(1);
});
