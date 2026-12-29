// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Page from "@/app/page";
import { createEngine } from "@/lib/engine/client";
import type { EngineConfig } from "@/lib/engine/protocol";
import { saveSecrets } from "@/lib/secrets";
import { excludedIn, getSettings, meaningIsOn, saveSettings } from "@/lib/settings";
import { removeEverything } from "@/lib/store";
import { createFakeEngine } from "./fake-workspace";
import { FakeFolder } from "./fake-vault";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, control, MODELS, press, resetApp, type } from "./ui-app";

vi.mock("@/lib/engine/client", () => ({ createEngine: vi.fn() }));

const vault = (name: string) => new FakeFolder({ "a.md": "x" }, name).handle;
const leaveOut = (vaultId: string, folders: string[]) => saveSettings((now) => ({ excluded: { ...now.excluded, [vaultId]: folders } }));
const leftOut = (vaultId: string) => excludedIn(getSettings(), vaultId);

let root: Root | null = null;
beforeEach(async () => {
  await resetApp();
  await removeEverything();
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
  const unlock = async () => {
    root = createRoot(document.body.appendChild(document.createElement("div")));
    root.render(<Page />);
    type(await until(() => $("input[autocomplete=current-password]")), "my pass");
    await press("Unlock");
  };
  await saveSecrets({ openrouter: "sk-or-test" }, "my pass");
  await unlock();
  await press("Choose vault folder");
  await until(() => $(".app .starter"));
  leaveOut(id, ["Health"]);
  saveSettings({ meaning: { enabled: true, model: "baai/bge-m3", vaultId: id, providers: ["deepinfra"] } });
  await until(() => configs.at(-1)!.embedding);

  // Chrome can't find the old name any more, and with so few notes it can't be told for certain
  Object.assign(folder, { isSameEntry: async () => false });
  folder = vault("Fjord notes 2027");
  configs.length = 0;
  await press("Settings");
  await press("Vault", await until(() => $(".settings-nav")));
  await press("Change folder");
  await until(() => configs.length && $(".app .starter"));
  expect(configs.every((c) => c.excluded.join() === "Health" && c.embedding === null)).toBe(true);
  expect(meaningIsOn(getSettings(), id)).toBe(false);

  const notice = await until(() => $(".notice"));
  expect(notice.textContent).toContain("Health");
  await press("Change in Settings", notice);
  await until(() => $(".settings-body h3")?.textContent === "Vault");
  await press("Close");
  expect($(".notice")).toBeTruthy(); // only reading it puts it away
  await press("OK", notice);
  await until(() => !$(".notice"));

  root!.unmount();
  document.body.innerHTML = "";
  await unlock();
  await until(() => $(".app .starter"));
  expect($(".notice")).toBeNull();
  expect(leftOut(id)).toEqual(["Health"]);
});
