// @vitest-environment jsdom
/** The memory as it is seen: opening it, looking around, changing and taking back. */
import "fake-indexeddb/auto";
import { useState } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MemoryView } from "@/app/components/memory/MemoryView";
import { makeLock } from "@/lib/lock";
import { Memory } from "@/lib/memory/memory";
import { Safe } from "@/lib/safe";
import { ActionsContext, type Actions } from "@/lib/use-actions";
import { MemoryContext, type MemoryContextValue } from "@/lib/use-memory";
import { FakeRemote } from "./fake-remote";
import { until } from "./helpers";

let root: Root;
let remote: FakeRemote;
let memory: Memory;
const openChat = vi.fn();
const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const named = (words: string) => [...document.querySelectorAll<HTMLElement>("button, summary, label")].find((b) => [b.getAttribute("aria-label") ?? b.textContent, b.querySelector(".lib-title")?.textContent].some((t) => t?.trim() === words));
const press = async (words: string) => {
  const button = await until(() => named(words));
  await act(async () => button.click());
};
const type = async (label: string, text: string) =>
  act(async () => {
    const field = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].find((f) => f.getAttribute("aria-label") === label || f.closest("label")?.textContent?.startsWith(label))!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

function Stage({ value, onLearnNotes = null }: { value: MemoryContextValue; onLearnNotes?: (() => void) | null }) {
  const [chosen, choose] = useState<string | null>(null);
  return (
    <ActionsContext.Provider value={{ openChat } as unknown as Actions}>
      <MemoryContext.Provider value={value}>
        <MemoryView chosen={chosen} onChoose={choose} onClose={() => {}} onLearnNotes={onLearnNotes} />
      </MemoryContext.Provider>
    </ActionsContext.Provider>
  );
}
const show = async (value: Partial<MemoryContextValue>) => act(async () => root.render(<Stage value={{ remote: null, safe: null, memory: null, problem: null, learning: false, meaning: null, ...value }} />));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  document.body.innerHTML = "<div id=root></div>";
  root = createRoot(document.getElementById("root")!);
  remote = new FakeRemote();
  memory = await Memory.open(remote, (await makeLock("a fine passphrase", 100_000)).key);
  memory.steps([
    { do: "add", id: "sea", kind: "theme", title: "Sailing" },
    { do: "add", id: "boat", kind: "branch", title: "The boat", text: "Called Marlin.", parent: "sea" },
    { do: "add", id: "berth", kind: "point", title: "Berth in Oslo", text: "1400 kroner.", parent: "boat" },
    { do: "add", id: "work", kind: "theme", title: "Work" },
  ], { kind: "chat", id: "c1", title: "Berths", at: 1 });
});
afterEach(async () => {
  await act(async () => root.unmount());
  memory.close();
});

test("without a passphrase one is set, twice the same and long enough", async () => {
  const safe = new Safe(remote, "ada", 100_000);
  await safe.look();
  await show({ safe });
  expect(document.body.textContent).toContain("Nobody can recover it.");
  expect((named("Set passphrase") as HTMLButtonElement).disabled).toBe(true);
  await type("Passphrase", "four words in row");
  await type("Once more", "four words in raw");
  await press("Set passphrase");
  expect($("[role=alert]")!.textContent).toContain("aren’t the same");
  await type("Once more", "four words in row");
  await press("Set passphrase");
  await until(() => safe.state.is === "open");
  expect([...document.querySelectorAll("textarea")].every((t) => t.getAttribute("autocomplete") === "off")).toBe(true);
});

test("a wrong passphrase is said, and the right one opens", async () => {
  const safe = new Safe(remote, "ada", 100_000);
  await safe.create("four words in row", false);
  await safe.close();
  await show({ safe });
  expect(document.body.textContent).toContain("Your memory is locked");
  await type("Your passphrase", "four words in raw");
  await press("Open");
  await until(() => $("[role=alert]")?.textContent?.includes("isn’t right"));
  await type("Your passphrase", "four words in row");
  await press("Open");
  await until(() => safe.state.is === "open");
});

test("the list leads to an entry, to what it belongs to, and to the chat it came from", async () => {
  await show({ memory });
  await press("List");
  await press("What is below The boat");
  await press("Berth in Oslo");
  expect($(".node-card")!.textContent).toContain("1400 kroner.");
  expect($(".node-card")!.textContent).toContain("askvault concluded this");
  await act(async () => $<HTMLButtonElement>(".node-row.kind")!.click());
  expect(openChat).toHaveBeenCalledWith("c1");
  await press("The boat"); // the way up
  expect($(".node-card h3")!.textContent).toBe("The boat");
});

test("searching leaves what fits, with what it belongs to", async () => {
  await show({ memory });
  await press("List");
  await type("Search the memory", "berth");
  await until(() => $(".memory-tree")!.textContent === "Sailing1The boat1Berth in Oslo");
  await type("Search the memory", "zeppelin");
  await until(() => document.body.textContent!.includes("Nothing fits"));
});

test("what is edited counts as said by the person, and can be taken back", async () => {
  await show({ memory });
  await press("List");
  await press("Sailing");
  await press("Edit");
  await type("Title", "Sea and sails");
  await press("Save");
  expect(memory.graph.nodes.sea).toMatchObject({ title: "Sea and sails", sure: "said" });
  await press("Add below");
  await type("Title", "Wants to reach Shetland");
  await press("Add");
  expect(Object.values(memory.graph.nodes).find((n) => n.title === "Wants to reach Shetland")).toMatchObject({ parent: "sea", sure: "said" });
  await press("Learned");
  await press("Undo");
  expect(Object.values(memory.graph.nodes).some((n) => n.title === "Wants to reach Shetland")).toBe(false);
  await press("Undo");
  expect(memory.graph.nodes.sea.title).toBe("Sailing");
});

test("deleting asks first, and says how much goes along", async () => {
  await show({ memory });
  await press("List");
  await press("Sailing");
  await press("Delete Sailing");
  expect(memory.graph.nodes.sea).toBeTruthy();
  await press("Delete it and 2 below?");
  expect(Object.keys(memory.graph.nodes)).toEqual(["work"]);
});

test("after the last theme is deleted, what was learned can still be reached and undone", async () => {
  memory.steps([{ do: "delete", id: "work" }], null);
  await show({ memory });
  await press("List");
  await press("Sailing");
  await press("Delete Sailing");
  await press("Delete it and 2 below?");
  expect(memory.graph.nodes).toEqual({});
  expect($(".memory-empty")!.textContent).toContain("What was deleted can be undone under Learned.");
  await press("Learned");
  expect($(".learned")!.textContent).toContain("DeletedBerth in Oslo");
  await press("Undo");
  expect(Object.keys(memory.graph.nodes).sort()).toEqual(["berth", "boat", "sea"]);
});

test("an undo that can't be done yet says why next to its button, and stays", async () => {
  memory.steps([{ do: "delete", id: "berth" }], { kind: "self", id: "", title: "Changed by you", at: 2 });
  memory.steps([{ do: "delete", id: "boat" }], { kind: "self", id: "", title: "Changed by you", at: 3 });
  await show({ memory });
  await press("Learned");
  const cards = () => [...document.querySelectorAll<HTMLElement>(".learned > li")];
  const undo = (card: number) => act(async () => [...cards()[card].querySelectorAll("button")].find((b) => b.textContent === "Undo")!.click());
  await undo(1); // the point, whose branch is gone as well
  expect(cards()).toHaveLength(3);
  expect(cards()[1].querySelector("[role=status]")!.textContent).toBe("Nothing was undone. “Berth in Oslo” was below “The boat”, which was deleted later. Undo that first.");
  await undo(0);
  expect(cards()).toHaveLength(2);
  expect($(".learned [role=status]")).toBeNull();
  await undo(0);
  expect(Object.keys(memory.graph.nodes).sort()).toEqual(["berth", "boat", "sea", "work"]);

  // the first change made all four, and one of them has got something of its own since
  await act(async () => void memory.steps([{ do: "add", id: "ship", kind: "point", title: "New ship", parent: "work" }], { kind: "chat", id: "c2", title: "Ships", at: 4 }));
  await undo(1);
  expect(Object.keys(memory.graph.nodes).sort()).toEqual(["ship", "work"]);
  expect(cards()[1].querySelector("[role=status]")!.textContent).toBe("Not all of it was undone. “Work” has “New ship” below it now. Undo or delete that first.");
  expect(cards()[1].querySelector("ul")!.textContent).toBe("AddedWork"); // what is left of it
});

test("a memory that was never used, or was forgotten, has no list of what was learned", async () => {
  await show({ memory });
  await press("Learned");
  await act(async () => memory.forgetAll());
  expect(named("Learned")).toBeUndefined();
  expect($(".memory-empty")!.textContent).toContain("Nothing yet");
  expect($(".memory-empty")!.textContent).not.toContain("Learned");
});
