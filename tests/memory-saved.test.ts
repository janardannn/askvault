import "fake-indexeddb/auto";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { UIMessage } from "ai";
import type { AskRequest } from "@/lib/analysis/ask";
import type { StoredChat } from "@/lib/chats";
import { keepChunks, openChunks } from "@/lib/chunks";
import { CantOpen, makeLock, WrongPassphrase } from "@/lib/lock";
import { keepOpen, keptKey } from "@/lib/lock-store";
import { LockedItems } from "@/lib/locked-items";
import { LEFT, materialIn, nextToLearn, QUIET } from "@/lib/memory/from-chat";
import { EMPTY, type Origin, type Step } from "@/lib/memory/graph";
import { Memory } from "@/lib/memory/memory";
import { batches, learnFromChat, learnFromNotes, learnFromWish, together, BATCH } from "@/lib/memory/teach";
import { Safe } from "@/lib/safe";
import { FakeRemote } from "./fake-remote";

const ROUNDS = 100_000;
let key: CryptoKey;
let remote: FakeRemote;
const from: Origin = { kind: "self", id: "", title: "", at: 1 };
const theme = (id: string, title = id): Step => ({ do: "add", id, kind: "theme", title });
const titles = (m: Memory) => Object.values(m.graph.nodes).map((n) => n.title).sort();
beforeAll(async () => void ({ key } = await makeLock("a made up passphrase", ROUNDS)));
beforeEach(() => void (remote = new FakeRemote()));

// ---- saving

test("what is learned is there after opening it again, and unreadable on the server", async () => {
  const one = await Memory.open(remote, key);
  one.steps([theme("sea", "Sailing with Marlin")], from);
  expect(titles(one)).toEqual(["Sailing with Marlin"]); // at once
  await one.save();
  expect(remote.text).not.toContain("Marlin");
  expect(titles(await Memory.open(remote, key))).toEqual(["Sailing with Marlin"]);
});

test("two devices that learn at the same time keep both", async () => {
  const [one, two] = [await Memory.open(remote, key), await Memory.open(remote, key)];
  one.steps([theme("sea")], from);
  two.steps([theme("work")], from);
  await Promise.all([one.save(), two.save()]);
  await Promise.all([one.refresh(), two.refresh()]);
  expect(titles(one)).toEqual(["sea", "work"]);
  expect(two.graph).toEqual(one.graph);
});

test("without a connection it says so, and saves everything once that is back", async () => {
  const one = await Memory.open(remote, key);
  remote.offline = true;
  one.steps([theme("sea")], from);
  await vi.waitFor(() => expect(one.problem ?? "").toContain("can't be reached"));
  one.steps([theme("work")], from);
  remote.offline = false;
  one.retry(); // or after a second by itself
  await one.save();
  expect(one.problem).toBeNull();
  expect(titles(await Memory.open(remote, key))).toEqual(["sea", "work"]);
});

test("a memory behind another passphrase is never saved over", async () => {
  const one = await Memory.open(remote, key);
  one.steps([theme("sea")], from);
  await one.save();
  const other = (await makeLock("something else", ROUNDS)).key;
  await expect(Memory.open(remote, other)).rejects.toThrow(CantOpen);
  // it changed while this one was open
  const theirs = new FakeRemote();
  const two = await Memory.open(theirs, other);
  two.steps([theme("theirs")], from);
  await two.save();
  remote.items_.set("memory/graph", { ...theirs.items_.get("memory/graph")!, version: 7 });
  one.steps([theme("mine")], from);
  await vi.waitFor(() => expect(one.problem ?? "").toContain("changed on another device"));
  expect(remote.items_.get("memory/graph")!.version).toBe(7);
  one.close();
});

test("a change can be taken back, also from the other device", async () => {
  const one = await Memory.open(remote, key);
  const id = one.steps([theme("sea")], from);
  await one.save();
  const two = await Memory.open(remote, key);
  two.takeBack(id);
  await two.save();
  await one.refresh();
  expect(titles(one)).toEqual([]);
});

// ---- the passphrase

test("a passphrase is set, forgotten by the tab, and opens again", async () => {
  const safe = new Safe(remote, "ada", ROUNDS);
  expect((await safe.look()).is).toBe("none");
  await expect(safe.create("short", 0)).rejects.toThrow("at least 10");
  for (const easy of ["1234567890", "29.12.2026 18", "aaaaaaaaaaaa", "abababababab"]) await expect(safe.create(easy, 0)).rejects.toThrow("easy to guess");
  await safe.create("a fine passphrase", 0);
  expect(safe.state.is).toBe("open");
  expect(remote.text).not.toContain("fine");
  const later = new Safe(remote, "ada", ROUNDS);
  expect((await later.look()).is).toBe("closed");
  await expect(later.open("a fine passphrasf", 0)).rejects.toThrow(WrongPassphrase);
  expect(later.state.is).toBe("closed");
  await later.open("a fine passphrase", 0);
  expect(later.state.is).toBe("open");
});

test("it is kept open for 7 days when asked to, for this account and this lock only", async () => {
  const safe = new Safe(remote, "ada", ROUNDS);
  await safe.create("a fine passphrase", 7 * 24 * 60);
  expect((await new Safe(remote, "ada", ROUNDS).look()).is).toBe("open");
  expect((await new Safe(remote, "bob", ROUNDS).look()).is).toBe("closed");
  await keepOpen(key, "ada", "salt", 7 * 24 * 60, 0);
  expect(await keptKey("ada", "salt", 6 * 86_400_000)).toBeTruthy();
  expect(await keptKey("ada", "other", 0)).toBeNull();
  await keepOpen(key, "ada", "salt", 7 * 24 * 60, 0);
  expect(await keptKey("ada", "salt", 8 * 86_400_000)).toBeNull();
  await safe.close();
  expect((await new Safe(remote, "ada", ROUNDS).look()).is).toBe("closed");
});

test("a new passphrase opens everything that was there, and the old one nothing", async () => {
  const safe = new Safe(remote, "ada", ROUNDS);
  await safe.create("a fine passphrase", 7 * 24 * 60);
  const memory = await Memory.open(remote, (safe.state as { key: CryptoKey }).key);
  memory.steps([theme("sea")], from);
  await memory.save();
  await expect(safe.change("not this one", "a better passphrase")).rejects.toThrow(WrongPassphrase);
  await safe.change("a fine passphrase", "a better passphrase");
  const later = new Safe(remote, "ada", ROUNDS);
  expect((await later.look()).is).toBe("closed");
  await expect(later.open("a fine passphrase", 0)).rejects.toThrow(WrongPassphrase);
  await later.open("a better passphrase", 0);
  expect(titles(await Memory.open(remote, (later.state as { key: CryptoKey }).key))).toEqual(["sea"]);
});

test("two devices can't both set the first passphrase", async () => {
  const [one, two] = [new Safe(remote, "ada", ROUNDS), new Safe(remote, "ada", ROUNDS)];
  await Promise.all([one.look(), two.look()]);
  await one.create("a fine passphrase", 0);
  await expect(two.create("another passphrase", 0)).rejects.toThrow("on another device");
  expect(two.state.is).toBe("closed");
  await one.open("a fine passphrase", 0);
});

/** One device started over and has a new passphrase, while the memory is still open on another. */
async function startedOverElsewhere({ before, after }: { before: boolean; after: boolean }) {
  const [here, there] = [new Safe(remote, "ada", ROUNDS), new Safe(remote, "ada", ROUNDS)];
  await there.create("a fine passphrase", 0);
  await here.look();
  await here.open("a fine passphrase", 0);
  const keyOf = (safe: Safe) => (safe.state as { key: CryptoKey }).key;
  const memory = await Memory.open(remote, keyOf(here), 1, () => here.isCurrent());
  if (before) {
    memory.steps([theme("old")], from);
    await memory.save();
  }
  await there.startOver();
  await there.create("the next passphrase", 0);
  if (after) {
    const next = await Memory.open(remote, keyOf(there));
    next.steps([theme("new")], from);
    await next.save();
  }
  return { here, memory, whatIsSaved: async () => titles(await Memory.open(remote, keyOf(there))) };
}

test.each([
  { before: true, after: true },
  { before: true, after: false },
  { before: false, after: true },
  { before: false, after: false },
])("a device with the old passphrase never saves over a memory that was started over: %j", async (when) => {
  const { here, memory, whatIsSaved } = await startedOverElsewhere(when);
  memory.steps([theme("late")], from);
  await memory.save();
  expect(await whatIsSaved()).toEqual(when.after ? ["new"] : []);
  expect(here.state.is).toBe("closed"); // so it asks for the new one
  expect(memory.unsaved).toBe(0);
});

test("such a device finds out when it is looked at again, too", async () => {
  const { here, memory, whatIsSaved } = await startedOverElsewhere({ before: true, after: true });
  await memory.refresh();
  expect(here.state.is).toBe("closed");
  memory.steps([theme("late")], from);
  await memory.save();
  expect(await whatIsSaved()).toEqual(["new"]);
});

test("a new passphrase on another device changes nothing for one that is open", async () => {
  const [here, there] = [new Safe(remote, "ada", ROUNDS), new Safe(remote, "ada", ROUNDS)];
  await here.create("a fine passphrase", 0);
  await there.look();
  await there.change("a fine passphrase", "the next passphrase");
  const memory = await Memory.open(remote, (here.state as { key: CryptoKey }).key, 1, () => here.isCurrent());
  memory.steps([theme("sea")], from);
  await memory.save();
  expect(here.state.is).toBe("open");
  await there.open("the next passphrase", 0);
  expect(titles(await Memory.open(remote, (there.state as { key: CryptoKey }).key))).toEqual(["sea"]);
});

test("a memory that is damaged elsewhere is left as it is, and that is said", async () => {
  const memory = await Memory.open(remote, key);
  memory.steps([theme("sea")], from);
  await memory.save();
  const other = new LockedItems(remote, "memory");
  await other.get("graph");
  await other.save("graph", "bm90IGEgbWVtb3J5");
  memory.steps([theme("late")], from);
  await memory.save();
  expect(memory.problem).toContain("Reload the page");
  expect(await other.get("graph")).toBe("bm90IGEgbWVtb3J5");
});

test("starting over deletes chunks, memory and lock, and a new passphrase works", async () => {
  const safe = new Safe(remote, "ada", ROUNDS);
  await safe.create("a fine passphrase", 0);
  const open = () => (safe.state as { key: CryptoKey }).key;
  const store = new LockedItems(remote, "chunk");
  const notes = { store, key: open(), vaultId: "v1", label: "Fjord", notes: [{ path: "a.md", modified: 1, size: 2 }], read: async () => "Marlin" };
  await keepChunks(notes);
  const memory = await Memory.open(remote, open());
  memory.steps([theme("sea")], from);
  await memory.save();
  expect(remote.text).not.toContain("Marlin");
  await safe.startOver();
  expect(safe.state.is).toBe("none");
  expect([...remote.items_.values()].every((i) => i.gone)).toBe(true);
  await safe.create("the next passphrase", 0);
  expect(titles(await Memory.open(remote, open()))).toEqual([]);
  await keepChunks({ ...notes, key: open(), store: new LockedItems(remote, "chunk") });
  const found = await openChunks({ store, key: open(), vaultId: "v1", leftOut: () => false });
  expect(await found!.files[0].file.text()).toBe("Marlin");
});

// ---- learning

const says = (id: string, role: "user" | "assistant", text: string, more: object[] = []): UIMessage => ({ id, role, parts: [...more, { type: "text", text }] as UIMessage["parts"] });
const chatOf = (messages: UIMessage[], over: Partial<StoredChat> = {}): StoredChat => ({ id: "c1", title: "Berths", model: "m", vaultLabel: "Fjord", createdAt: 1, updatedAt: 1_000_000, messages, ...over });
const looked = { type: "tool-read_note", toolCallId: "t", state: "output-available", input: { path: "Diary.md" }, output: { text: "SECRETNOTE" } };
const talk = [says("1", "user", "My berth is in Oslo now."), says("2", "assistant", "Noted.", [looked])];

test("only what was said and answered is read, never what stood in notes", () => {
  const found = materialIn(chatOf(talk), EMPTY)!;
  expect(found.text).toContain("My berth is in Oslo now.");
  expect(found.text).toContain("Noted.");
  expect(found.text).not.toContain("SECRETNOTE");
  expect(found.upTo).toBe("2");
  expect(materialIn(chatOf(talk), { ...EMPTY, seen: { c1: "2" } })).toBeNull();
  const more = materialIn(chatOf([...talk, says("3", "user", "And it has power."), says("4", "assistant", "Good.")]), { ...EMPTY, seen: { c1: "2" } })!;
  expect(more.text).not.toContain("Oslo");
  expect(more.text).toContain("power");
});

test("nothing is read from before the memory was started, or let into the chat again", () => {
  const dated = (m: UIMessage, time: number) => ({ ...m, metadata: { createdAt: new Date(time).toISOString() } });
  const chat = chatOf([...talk, dated(says("3", "user", "And it has power."), 5_000), dated(says("4", "assistant", "Good."), 5_001)]);
  const read = (over: Partial<StoredChat>, since: number, seen = {}) => materialIn({ ...chat, ...over }, { ...EMPTY, since, seen })?.text ?? "";
  expect(read({}, 0)).toContain("Oslo");
  expect(read({}, 4_000)).toContain("power");
  expect(read({}, 4_000)).not.toContain("Oslo"); // it doesn't say when, and the chat is older
  expect(read({}, 4_000, { c1: "gone" })).not.toContain("Oslo"); // the last one that was read was replaced
  expect(read({ createdAt: 4_500 }, 4_000)).toContain("Oslo");
  expect(read({ learnFrom: 4_000 }, 0)).not.toContain("Oslo");
  expect(read({ learnFrom: 6_000 }, 0)).toBe("");
});

test("a chat has to be quiet first, and some are never learned from", () => {
  const now = 1_000_000 + 5_000;
  const chat = chatOf(talk);
  const next = (over: Partial<StoredChat> = {}, opts: Partial<Parameters<typeof nextToLearn>[2]> = {}, graph = EMPTY) =>
    nextToLearn([{ ...chat, ...over }], graph, { mine: new Set(["c1"]), active: "c1", busy: new Set(), now, ...opts });
  expect(next()!.wait).toBe(QUIET - 5_000);
  expect(next({}, { active: "c2" })!.wait).toBe(0); // left for another one
  expect(next({}, { mine: new Set() })!.wait).toBe(LEFT - 5_000); // answered elsewhere
  expect(next({}, { busy: new Set(["c1"]) })).toBeNull();
  expect(next({ memory: false })).toBeNull();
  expect(next({ hidden: true })).toBeNull();
  expect(next({}, {}, { ...EMPTY, seen: { c1: "2" } })).toBeNull();
  expect(next({}, {}, { ...EMPTY, since: 2_000_000 })).toBeNull();
  expect(next({ messages: talk.slice(0, 1) })).toBeNull(); // no answer yet
});

const teacher = (answer: string | Error, asked: AskRequest[] = []) => ({
  model: "small", signal: new AbortController().signal,
  ask: async (r: AskRequest) => {
    asked.push(r);
    if (answer instanceof Error) throw answer;
    return { text: answer, input: 1, output: 1, cost: 0.002, truncated: false };
  },
});
const adds = (title: string) => JSON.stringify({ steps: [{ do: "add", id: "a", kind: "theme", title, sure: "said" }] });

test("a chat is learned from once, with where it came from and what it cost", async () => {
  const memory = await Memory.open(remote, key, 0);
  await learnFromChat(memory, chatOf(talk), teacher(adds("Sailing")), () => false);
  const [node] = Object.values(memory.graph.nodes);
  expect(node).toMatchObject({ title: "Sailing", from: [{ kind: "chat", id: "c1", title: "Berths" }] });
  expect(memory.graph).toMatchObject({ seen: { c1: "2" }, spent: 0.002 });
  const asked: AskRequest[] = [];
  await learnFromChat(memory, chatOf(talk), teacher(adds("Again"), asked), () => false);
  expect(asked).toHaveLength(0);
});

test("an answer that makes no sense isn't asked for again, but a failed call is", async () => {
  const memory = await Memory.open(remote, key, 0);
  await expect(learnFromChat(memory, chatOf(talk), teacher(new Error("no credit")), () => false)).rejects.toThrow("no credit");
  expect(memory.graph.seen).toEqual({});
  await learnFromChat(memory, chatOf(talk), teacher("Sorry, I can't."), () => false);
  expect(memory.graph).toMatchObject({ seen: { c1: "2" }, spent: 0.002 }); // it was paid for
  memory.forgetChats(["c1"]);
  expect(memory.graph.seen).toEqual({});
});

test("a wish says what it did", async () => {
  const memory = await Memory.open(remote, key);
  expect(await learnFromWish(memory, "Remember that I sail", teacher(adds("Sailing")))).toEqual(["added: Sailing"]);
  expect(await learnFromWish(memory, "Remember nothing", teacher('{"steps":[]}'))).toEqual([]);
});

test("notes are read in batches, and one that fails doesn't stop the rest", async () => {
  const note = (path: string, text: string) => ({ path, title: path.replace(".md", ""), modified: 1, text });
  const made = batches([note("a.md", "short"), note("b.md", "x".repeat(BATCH + 10)), note('c".md', "end"), note("empty.md", " \n")]);
  expect(made.map((b) => together(b).from.title)).toEqual(["a", "b", "b and 1 more"]);
  expect(together(made[2]).text).toContain('name="c\'.md"');
  const memory = await Memory.open(remote, key);
  let n = 0;
  const steps: number[] = [];
  const result = await learnFromNotes(memory, [note("a.md", "x".repeat(BATCH)), note("b.md", "y".repeat(BATCH))], {
    ...teacher(""),
    ask: async (r) => (n++ ? teacher(adds("From b")).ask(r) : teacher(new Error("busy")).ask(r)),
  }, () => false, { onStep: (done) => steps.push(done) });
  expect(result).toMatchObject({ failed: 1, total: 2, leftOut: 0 });
  expect(steps).toEqual([1, 2]);
  expect(titles(memory)).toEqual(["From b"]);
});

test("an answer about notes or a wish that makes no sense is told, and what it cost is counted", async () => {
  const memory = await Memory.open(remote, key);
  const result = await learnFromNotes(memory, [{ path: "a.md", title: "a", modified: 1, text: "Much." }], teacher("Sorry, I can't."), () => false);
  expect(result).toMatchObject({ failed: 1, total: 1 });
  expect((result.problem as Error).message).toContain("can’t be used");
  await expect(learnFromWish(memory, "Remember the berth", teacher("Sure!"))).rejects.toThrow("can’t be used");
  expect(memory.graph.spent).toBeCloseTo(0.004);
});
