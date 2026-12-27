// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Page from "@/app/page";
import { createWorkspace } from "@/lib/create-workspace";
import { saveSecrets } from "@/lib/secrets";
import { loadKeyBlob, loadVaultHandle, saveModel } from "@/lib/store";
import { createFakeWorkspace } from "./fake-workspace";
import { FakeFolder } from "./fake-vault";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, control, MODELS, press, resetApp, type } from "./ui-app";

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
async function unlock(pass = "my pass") {
  type(await until(() => $("input[autocomplete=current-password]")), pass);
  await press("Unlock");
}

test("setting up asks for the folder read-only, then opens it", async () => {
  show();
  type(await until(() => $("input[autocomplete=off]")), "sk-or-test");
  type($("input[autocomplete=new-password]")!, "my pass");
  await press("Choose vault folder and continue");
  await until(() => $(".app .starter"));
  expect(picker).toHaveBeenCalledWith(expect.objectContaining({ mode: "read" }));
  expect(vi.mocked(createWorkspace).mock.calls[0][0]).toMatchObject({ vaultId: "id of Fjord notes", vaultLabel: "Fjord notes" });
});

test("a wrong passphrase opens nothing", async () => {
  await saveSecrets({ openrouter: "sk-or-test" }, "my pass");
  show();
  await unlock("not it");
  await until(() => $(".error"));
  expect(createWorkspace).not.toHaveBeenCalled();
});

test("locking lets go of the vault, and so does changing it", async () => {
  await saveSecrets({ openrouter: "sk-or-test" }, "my pass");
  show();
  await unlock();
  await until(() => $(".app .starter"));

  folder = named("Other notes");
  await press("Settings");
  await press("Vault", await until(() => $(".settings-nav")));
  await press("Change folder");
  await until(() => opened.length === 2 && $(".app .starter"));
  expect(opened[0].engine.named("close")).toHaveLength(1);
  expect(opened[0].storage.named("close")).toHaveLength(1);
  expect(opened[1].workspace.vaultId).toBe("id of Other notes");

  await press("Lock");
  await until(() => control("Unlock") ?? $("input[autocomplete=current-password]"));
  await until(() => opened[1].engine.named("close").length === 1);
  expect($(".app")).toBeNull();
});

test("removing the key closes the vault and keeps nothing to unlock", async () => {
  await saveSecrets({ openrouter: "sk-or-test" }, "my pass");
  show();
  await unlock();
  await until(() => $(".app .starter"));
  await press("Settings");
  await press("Reset", await until(() => $(".settings-nav")));
  await press("Remove key");
  expect(loadKeyBlob()).not.toBeNull();
  await press("Yes, remove it");
  await until(() => $("input[autocomplete=new-password]"));
  expect(loadKeyBlob()).toBeNull();
  await until(() => opened[0].engine.named("close").length === 1);
});

test("removing everything in another tab closes the vault here", async () => {
  await saveSecrets({ openrouter: "sk-or-test" }, "my pass");
  show();
  await unlock();
  await until(() => $(".app .starter"));
  localStorage.clear(); // what the other tab does
  window.dispatchEvent(new StorageEvent("storage", { key: "askvault.keyBlob" }));
  await until(() => $("input[autocomplete=new-password]"));
  await until(() => opened[0].storage.named("close").length === 1);
});

test("a vault that can't be opened is explained, and can be chosen again", async () => {
  await saveSecrets({ openrouter: "sk-or-test" }, "my pass");
  vi.mocked(createWorkspace).mockRejectedValueOnce(new Error("The search engine stopped working."));
  show();
  await unlock();
  expect((await until(() => $(".error"))).textContent).toContain("The search engine stopped working.");
  await press("Choose vault folder");
  await until(() => $(".app .starter"));
});

test("a model chosen in another tab is used here too", async () => {
  await saveSecrets({ openrouter: "sk-or-test" }, "my pass");
  show();
  await unlock();
  await until(() => $(".app .starter"));
  saveModel("maker/steady"); // what the other tab writes
  window.dispatchEvent(new StorageEvent("storage", { key: "askvault.model" }));
  await until(() => $(".topbar .switcher-label")?.textContent === "Steady");
});

test("if the whole window can't be drawn, the vault stays open for another try", async () => {
  await saveSecrets({ openrouter: "sk-or-test" }, "my pass");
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
  await unlock();
  await until(() => $(".error-page"));
  broken = false;
  await press("Try again");
  await until(() => $(".app .starter"));
  expect(opened).toHaveLength(1);
});
