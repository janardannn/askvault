// @vitest-environment jsdom
/** The locked copy keeps itself like the folder while askvault is open: when it starts, what makes it start again, and what must never empty it. */
import "fake-indexeddb/auto";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Engine } from "@/lib/engine/protocol";
import { makeLock, unseal, type LockedKey } from "@/lib/lock";
import { LockedItems } from "@/lib/locked-items";
import { ServerProblem, type Remote } from "@/lib/remote";
import { Safe } from "@/lib/safe";
import { openCopy, startCopy, stopCopy } from "@/lib/saved-copy";
import { leaveOut } from "@/lib/settings";
import { useCopy, type CopyState } from "@/lib/use-copy";
import { MemoryContext } from "@/lib/use-memory";
import { useVaultView, type VaultView } from "@/lib/use-vault";
import type { Workspace } from "@/lib/workspace";
import { engineHere } from "./engine-here";
import { fakeLocks } from "./engine-fakes";
import { allSaved, startDesk, type FakeServer } from "./fake-server";
import { FakeFolder } from "./fake-vault";
import { createFakeFiles } from "./fake-workspace";
import { until } from "./helpers";

const PASSPHRASE = "four words in a row";
const V = "vault-1";
const QUIET = 10;
let locked: LockedKey;
let key: CryptoKey;
let server: FakeServer;
let safe: Safe;
let vault: FakeFolder;
let root: Root;
let workspace: Workspace;
let read: string[];
/** Awaited before each note is read. */
let hold: ((path: string) => Promise<void>) | null;
let state: CopyState = { is: "off" };
let states: string[];
let view: VaultView;

beforeAll(async () => void ({ saved: locked, key } = await makeLock(PASSPHRASE, 100_000)));
beforeEach(async () => {
  ({ server } = await startDesk());
  Object.defineProperty(navigator, "locks", { value: fakeLocks(), configurable: true });
  await new LockedItems(server.remote, "lock").save("key", JSON.stringify(locked));
  safe = new Safe(server.remote, "ada");
  await safe.look();
  vault = new FakeFolder({ "Work/Plan.md": "The zebra boat.", "Work/Berths.md": "Four berths.", "Health/Visit.md": "The giraffe pills." }, "Fjord");
  read = [];
  states = [];
  hold = null;
});
afterEach(() => {
  close();
  vi.useRealTimers();
});

function Keeper({ workspace }: { workspace: Workspace }) {
  view = useVaultView(workspace, "Fjord");
  state = useCopy(workspace, view, QUIET);
  if (states.at(-1) !== state.is) states.push(state.is);
  return null;
}
/** Like closing the tab. */
function close() {
  root.unmount();
  state = { is: "off" };
  view = null!;
}
async function open({ remote = server.remote, ...over }: Partial<Workspace> & { remote?: Remote } = {}) {
  const engine = await engineHere({ kind: "handle", handle: vault.handle });
  const readNote: Engine["readNote"] = async (path, o) => {
    read.push(path);
    await hold?.(path);
    return engine.readNote(path, o);
  };
  workspace = { vaultId: V, engine: { ...engine, readNote }, analysis: null!, files: createFakeFiles(), folder: { kind: "handle", handle: vault.handle }, ...over };
  root = createRoot(document.createElement("div"));
  const held = { remote, safe, memory: null, problem: null, learning: false, meaning: null };
  root.render(
    <MemoryContext.Provider value={held}>
      <Keeper workspace={workspace} />
    </MemoryContext.Provider>,
  );
  await until(() => view?.notes);
}
/** A yes, the passphrase, and everything saved. */
async function openAndSave() {
  startCopy(V);
  await safe.open(PASSPHRASE, false);
  await open();
  await until(() => state.is === "saved");
}
const pause = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const chunkSaves = () => server.saves.filter((s) => s.kind === "chunk").length;
async function inDatabase(): Promise<string> {
  return (await Promise.all(server.ids("chunk").map(async (id) => JSON.stringify(await unseal(key, `chunk/${id}`, server.data("chunk", id)))))).join("\n");
}
/** `until` for what has to be opened first. */
const becomes = (check: (inside: string) => boolean) => vi.waitFor(async () => expect(check(await inDatabase())).toBe(true), 3000);

test("nothing is sent before there was a yes, and then not before the passphrase is open", async () => {
  await open();
  await pause();
  expect(state).toEqual({ is: "off" });
  startCopy(V);
  await until(() => state.is === "waiting");
  await pause();
  expect(read).toEqual([]);
  expect(chunkSaves()).toBe(0);
  await safe.open(PASSPHRASE, false);
  await until(() => state.is === "saved");
  expect(state).toMatchObject({ notes: 3 });
  expect(states).toEqual(["off", "waiting", "saving", "saved"]);
});

test("locking it again stops a save that is going on", async () => {
  for (let i = 0; i < 100; i++) vault.write(`Log/${i}.md`, `Day ${i}`, i + 1);
  startCopy(V);
  await safe.open(PASSPHRASE, false);
  let go = () => {};
  hold = (path) => (path === "Log/50.md" ? new Promise((r) => (go = r)) : Promise.resolve());
  await open();
  await until(() => read.includes("Log/50.md"));
  await safe.close();
  await until(() => state.is === "waiting");
  const so = read.length;
  go();
  await pause();
  expect(read.length).toBeLessThanOrEqual(so + 1);
  expect(await openCopy(server.remote, key, V)).toBeNull();
});

test("a folder that is left out while askvault is open leaves the database by itself", async () => {
  await openAndSave();
  expect(await inDatabase()).toContain("giraffe");
  leaveOut(V, ["Health"]);
  await becomes((all) => !/giraffe|Health/.test(all));
  expect(await inDatabase()).toContain("zebra");
});

test("also when that leaves no notes at all", async () => {
  await openAndSave();
  leaveOut(V, ["Health", "Work"]);
  await becomes((all) => !/giraffe|zebra|berths|Work/.test(all));
});

test("also when it is the saved copy that is open, and not the folder", async () => {
  await openAndSave();
  close();
  const before = (await openCopy(server.remote, key, V))!;
  await open({ folder: before.source, copy: { at: before.at, missing: 0 } });
  await pause();
  const saves = chunkSaves();
  expect(saves).toBeGreaterThan(0);
  leaveOut(V, ["Health"]);
  await becomes((all) => !/giraffe|Health/.test(all));
  const after = (await openCopy(server.remote, key, V))!;
  expect(after.source.files.map((f) => f.path).sort()).toEqual(["Work/Berths.md", "Work/Plan.md"]);
  expect(after.at).toBe(before.at); // it still is as old as it was
});

test("an open copy that nothing is left out of is never saved over itself", async () => {
  await openAndSave();
  close();
  const copy = (await openCopy(server.remote, key, V))!;
  const saves = chunkSaves();
  await open({ folder: copy.source, copy: { at: copy.at, missing: 0 } });
  await pause();
  expect(chunkSaves()).toBe(saves);
});

test("checking the folder again while the copy is saved doesn't start it from the beginning", async () => {
  startCopy(V);
  await safe.open(PASSPHRASE, false);
  let go = () => {};
  hold = (path) => (path === "Work/Berths.md" ? new Promise((r) => (go = r)) : Promise.resolve());
  await open();
  await until(() => read.includes("Work/Berths.md"));
  for (let i = 0; i < 3; i++) {
    const { notes } = view;
    view.sync();
    await until(() => view.notes !== notes); // a new list with the same notes
    await pause(20);
  }
  go();
  await until(() => state.is === "saved");
  await pause();
  expect([...read].sort()).toEqual(["Health/Visit.md", "Work/Berths.md", "Work/Plan.md"]);
  expect((await openCopy(server.remote, key, V))!.source.files).toHaveLength(3);
});

test("what changes in the folder is brought in when the folder is checked", async () => {
  await openAndSave();
  vault.write("Work/Plan.md", "The pelican boat.");
  vault.files.delete("Work/Berths.md");
  view.sync();
  await becomes((all) => all.includes("pelican") && !/zebra|Berths/.test(all));
  await until(() => state.is === "saved" && state.notes === 2);
});

test("a folder that is suddenly empty or can't be read never empties the copy", async () => {
  await openAndSave();
  const before = server.ids("chunk").sort();
  const files = new Map(vault.files);
  vault.files.clear();
  view.sync();
  await until(() => view.notes?.length === 0);
  await pause();
  expect(server.ids("chunk").sort()).toEqual(before);
  expect((await openCopy(server.remote, key, V))!.source.files).toHaveLength(3);

  vault.files = files;
  vault.revoked = true;
  view.sync();
  await until(() => view.status?.state === "error");
  await pause();
  expect((await openCopy(server.remote, key, V))!.source.files).toHaveLength(3);

  vault.revoked = false; // and it goes on once the folder is back
  vault.write("Work/New.md", "A pelican.");
  view.sync();
  await until(() => state.is === "saved" && state.notes === 4);
});

test("when it can't be saved it says why, and tries again by itself", async () => {
  let isDown = true;
  const remote: Remote = {
    ...server.remote,
    save: async (item) => {
      if (isDown) throw new ServerProblem("database", "Your database can't be reached.", 503);
      return server.remote.save(item);
    },
  };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  startCopy(V);
  await safe.open(PASSPHRASE, false);
  await open({ remote });
  await until(() => state.is === "failed");
  expect(state).toEqual({ is: "failed", why: "Your database can't be reached." });
  isDown = false;
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  await until(() => state.is === "saved");
});

test("once the copy is deleted it isn't made again", async () => {
  await openAndSave();
  await stopCopy(server.remote, V);
  await until(() => state.is === "off");
  vault.write("Work/Plan.md", "Something new.");
  view.sync();
  await pause();
  await allSaved();
  expect(server.ids("chunk")).toEqual([]);
});

test("a copy that was deleted on another device doesn't come back from here", async () => {
  await openAndSave();
  const settings = server.data("setting", "settings");
  for (const id of server.ids("chunk")) server.delete("chunk", id);
  server.put("setting", "settings", { ...settings, copies: [] });
  const so = chunkSaves();
  vault.write("Work/New.md", "Something new.", 99);
  view.sync();
  await until(() => state.is === "off");
  await pause();
  expect(chunkSaves()).toBe(so);
  expect(server.ids("chunk")).toEqual([]);
});

test("after somebody started over on another device, nothing is saved with the old key", async () => {
  await openAndSave();
  const there = new Safe(server.remote, "ada", 100_000);
  await there.look();
  await there.startOver();
  await there.create("the next passphrase", false);
  const so = chunkSaves();
  vault.write("Work/New.md", "Something new.", 99);
  view.sync();
  await until(() => state.is === "waiting");
  await pause();
  expect(safe.state.is).toBe("closed");
  expect(chunkSaves()).toBe(so);
});
