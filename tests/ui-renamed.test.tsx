// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Page from "@/app/page";
import { createWorkspace } from "@/lib/create-workspace";
import type { EngineConfig } from "@/lib/engine/protocol";
import { excludedIn, getSettings, meaningIsOn, saveSettings } from "@/lib/settings";
import { rememberVault, removeEverything } from "@/lib/store";
import { comesFromElsewhere, serverInUse } from "./fake-server";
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

type Handle = FileSystemDirectoryHandle;
const refuse = (name: string) => async () => {
  throw Object.assign(new Error(name), { name });
};
const vault = (name: string) => new FakeFolder({ "a.md": "x" }, name).handle;
/** What Chrome gives for a folder that was renamed, moved or deleted. */
const loses = (handle: Handle, error = "NotFoundError") => Object.assign(handle, { entries: () => ({ next: refuse(error) }), isSameEntry: refuse(error) });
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
  vi.mocked(createWorkspace).mockImplementation(async ({ vaultId }) => {
    id = vaultId;
    const fake = createFakeWorkspace({ vaultId });
    const { configure } = fake.workspace.engine;
    fake.workspace.engine.configure = (c) => (configs.push(c), configure(c));
    return fake.workspace;
  });
  let folder = vault("Fjord notes");
  Object.assign(window, { showDirectoryPicker: async () => folder });
  const open = async () => {
    root = createRoot(document.body.appendChild(document.createElement("div")));
    root.render(<Page />);
    type(await until(() => $("input[autocomplete=off]")), "sk-or-test");
    await press("Choose vault folder and continue");
  };
  await open();
  await until(() => $(".app .starter"));
  leaveOut(id, ["Health"]);
  saveSettings({ meaning: { enabled: true, model: "baai/bge-m3", vaultId: id, providers: ["deepinfra"] } });
  await until(() => configs.at(-1)!.embedding);

  loses(folder);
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
  await open();
  await until(() => $(".app .starter"));
  expect($(".notice")).toBeNull();
  expect(leftOut(id)).toEqual(["Health"]);
});

test("every vault the new one may have been counts, and only those", async () => {
  const gone = vault("Old name");
  const twin = vault("Notes");
  const locked = vault("Another");
  const other = vault("Work notes");
  leaveOut(await rememberVault(gone), ["Private", "Health"]);
  leaveOut(await rememberVault(twin), ["Health", "Money"]);
  leaveOut(await rememberVault(locked), ["Letters"]);
  leaveOut(await rememberVault(other), ["Clients"]);
  loses(gone);
  loses(locked, "NotAllowedError"); // without permission nobody can tell whether it's still there

  const id = await rememberVault(vault("Notes"));
  expect([...leftOut(id)].sort()).toEqual(["Health", "Letters", "Money", "Private"]);
  expect(getSettings().carriedOver).toEqual({ [id]: leftOut(id) });
});

test("the list every vault used to share still counts for each of them, also when another folder joins it", async () => {
  await comesFromElsewhere("setting", "settings", { excluded: ["Health"] });
  const old = vault("Notes");
  leaveOut("another vault", ["Work"]);
  await rememberVault(old);
  expect(getSettings().carriedOver).toEqual({});
  loses(old);
  const id = await rememberVault(vault("Notes 2"));
  expect(leftOut(id)).toEqual(["Health"]);
  expect(getSettings().carriedOver).toEqual({}); // it was never in doubt

  const gone = vault("Diary");
  leaveOut(await rememberVault(gone), ["Letters"]);
  loses(gone);
  expect(leftOut(await rememberVault(vault("Diary 2")))).toEqual(["Health", "Letters"]);
});

test("a vault that is known keeps its own list, and one with nothing left out has nothing to say", async () => {
  const mine = vault("Notes");
  const id = await rememberVault(mine);
  const gone = vault("Gone");
  leaveOut(await rememberVault(gone), []);
  loses(gone);
  const next = await rememberVault(vault("New"));
  expect(getSettings()).toMatchObject({ carriedOver: {} });
  expect(leftOut(next)).toEqual([]);

  leaveOut(next, ["Health"]);
  expect(await rememberVault(mine)).toBe(id); // although the check of the lost folder throws
  expect(leftOut(id)).toEqual([]);
});

test("a vault that gets its old name back also keeps what was left out under the other name", async () => {
  const now = (...folders: string[]) => new FakeFolder(Object.fromEntries(["a.md", ...folders.map((f) => `${f}/b.md`)].map((p) => [p, "x"])), "Garden").handle;
  const first = now("Health", "Private");
  const id = await rememberVault(first);
  leaveOut(id, ["Health"]);
  const { entries, isSameEntry } = first as any;

  loses(first);
  const renamed = Object.assign(now("Health", "Private"), { name: "Garden 2027" });
  const other = await rememberVault(renamed);
  expect(leftOut(other)).toEqual(["Health"]);
  leaveOut(other, ["Health", "private", "Not here any more"]);
  await rememberVault(vault("Something else")); // a look at another vault in between changes nothing

  Object.assign(first, { entries, isSameEntry });
  loses(renamed, "NotAllowedError");
  expect(await rememberVault(first)).toBe(id);
  expect(leftOut(id)).toEqual(["Health", "private"]);
  expect(getSettings().carriedOver[id]).toEqual(["private"]);

  // taken back on purpose, so it stays that way until the other name has been in use again
  leaveOut(id, ["Health"]);
  await rememberVault(first);
  expect(leftOut(id)).toEqual(["Health"]);
});

test("two vaults that both exist never share what is left out", async () => {
  const [work, home] = [vault("Work"), vault("Home")];
  const away = { entries: (work as any).entries };
  leaveOut(await rememberVault(work), ["a.md"]);
  Object.assign(work, { entries: () => ({ next: refuse("NotAllowedError") }) }); // Chrome was restarted
  const id = await rememberVault(home);
  leaveOut(id, []);
  Object.assign(work, away);
  await rememberVault(work);
  expect(await rememberVault(home)).toBe(id);
  expect(leftOut(id)).toEqual([]);
  Object.assign(work, { entries: () => ({ next: refuse("NotAllowedError") }) });
  await rememberVault(home);
  expect(leftOut(id)).toEqual([]);
});
