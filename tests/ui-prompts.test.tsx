// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { NoteMeta, NotePage } from "@/lib/engine/protocol";
import { addPrompt, BUILT_IN, loadPrompts, LONGEST_PROMPT, ownPrompts, showBuiltIn } from "@/lib/prompts";
import { choosePromptFolder, getSettings, leaveOut, saveSettings } from "@/lib/settings";
import { usePrompts } from "@/lib/use-prompts";
import { VaultContext, type VaultView } from "@/lib/use-vault";
import { WorkspaceContext } from "@/lib/use-workspace";
import type { FakeNote } from "./fake-notes";
import { comesFromElsewhere } from "./fake-server";
import { createFakeWorkspace, type FakeOptions } from "./fake-workspace";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, control, key, MODELS, openApp, press, resetApp, type } from "./ui-app";

beforeEach(resetApp);
const roots: Root[] = [];
afterEach(async () => {
  await act(async () => roots.splice(0).forEach((root) => root.unmount()));
  await closeApp();
});

const NOTES: Record<string, FakeNote> = {
  "Prompts/Standup.md": { date: "2026-12-01", text: "---\ntags: [a]\n---\nWhat did I finish {{yesterday}}?" },
  "Prompts/Work/Client [A] #1.md": { date: "2026-12-01", text: "Prepare for {{client}}" },
  "Journal/2026-12-01.md": { date: "2026-12-01", text: "# 2026-12-01\n\nRain." },
};

async function show(opts: FakeOptions = {}) {
  stubOpenRouter(MODELS, () => sse("ok"));
  const fake = await openApp({ notes: NOTES, vaultId: "v", ...opts });
  await press("Settings");
  await press("Prompts", await until(() => $(".settings-nav")));
  const body = await until(() => ($(".settings-body h3")?.textContent === "Prompts" ? $(".settings-body") : null));
  return { ...fake, body: body! };
}
const own = () => ownPrompts(loadPrompts()).map((p) => p.name);
const rows = () => $$("[data-prompt] .lib-title").map((x) => x.textContent);
const field = (label: string) => $$(".prompt-form label").find((l) => l.textContent!.startsWith(label))!.querySelector<HTMLElement>("input, textarea")!;
const focused = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;

// ---- your prompts -----------------------------------------------------------

test("a prompt is written, saved and changed, and the focus always has somewhere to go", async () => {
  const { body } = await show();
  expect(body.textContent).toContain("Type / at the start of the message box");
  expect(body.textContent).toContain("You have none yet");
  await press("New prompt", body);
  await until(() => $(".prompt-form"));
  expect(document.activeElement).toBe(field("Name"));

  await press("Save", body);
  expect((await until(() => $(".prompt-form .set-result.bad"))).textContent).toContain("This prompt is empty");
  type(field("Name"), "Plan my day");
  type(field("Prompt"), "What is on for {{today}}?");
  await press("Save", body);
  await until(() => rows()[0] === "Plan my day");
  expect($(".prompt-form")).toBeNull();
  await until(() => focused() === "New prompt");
  expect(ownPrompts(loadPrompts())).toMatchObject([{ name: "Plan my day", text: "What is on for {{today}}?" }]);

  await press("Change Plan my day", body);
  await until(() => $(".prompt-form"));
  expect((field("Prompt") as HTMLTextAreaElement).value).toBe("What is on for {{today}}?");
  type(field("Name"), "Plan");
  await press("Save", body);
  await until(() => rows()[0] === "Plan");
  await until(() => focused() === "Change Plan");
});

test("Escape closes the editor, and never throws away what was typed", async () => {
  const { body } = await show();
  await press("New prompt", body);
  await until(() => $(".prompt-form"));
  key("Escape", {}, field("Name"));
  await until(() => !$(".prompt-form"));
  expect($(".settings")).not.toBeNull();

  await press("New prompt", body);
  await until(() => $(".prompt-form"));
  type(field("Prompt"), "Long and precious");
  key("Escape", {}, field("Prompt"));
  expect((await until(() => $(".prompt-form .set-result"))).textContent).toContain("Choose Save or Cancel first");
  expect((field("Prompt") as HTMLTextAreaElement).value).toBe("Long and precious");
  await press("Cancel", body);
  await until(() => !$(".prompt-form"));
  expect(own()).toEqual([]);
  key("Escape");
  await until(() => !$(".settings"));
});

test("nothing outside the editor throws away what was typed", async () => {
  addPrompt("Plan", "x");
  const { body } = await show();
  await press("Change Plan", body);
  await until(() => $(".prompt-form"));
  type(field("Prompt"), "Long and precious");
  const stays = async (leave: () => unknown) => {
    await leave();
    expect((await until(() => $(".prompt-form .set-result"))).textContent).toContain("Choose Save or Cancel first");
    expect((field("Prompt") as HTMLTextAreaElement).value).toBe("Long and precious");
  };
  await stays(() => $(".backdrop")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
  await stays(() => press("Close", $(".settings")!));
  await stays(() => press("Storage", $(".settings-nav")!));
  await stays(() => press("About", $(".settings-nav")!));
  await stays(() => press("New prompt", body));
  await press("Save", body);
  await until(() => !$(".prompt-form"));
  expect(ownPrompts(loadPrompts())).toMatchObject([{ text: "Long and precious" }]);
  await press("Close", $(".settings")!);
  await until(() => !$(".settings"));
});

test("prompts are put in order and deleted from the keyboard", async () => {
  for (const name of ["One", "Two", "Three"]) addPrompt(name, "x");
  const { body } = await show();
  expect(rows()).toEqual(["One", "Two", "Three"]);
  expect(control("Move One up", body)).toBeUndefined(); // disabled
  control("Move One down", body)!.focus();
  await press("Move One down", body);
  await until(() => rows().join() === "Two,One,Three");
  await until(() => focused() === "Move One down");
  await press("Move One down", body);
  await until(() => rows().join() === "Two,Three,One");
  await until(() => focused() === "Move One up"); // it can't go further down

  await press("Delete Three", body);
  expect(own()).toHaveLength(3); // asks first
  await press("Delete?", body);
  await until(() => rows().join() === "Two,One");
  await until(() => focused() === "Change One");
  for (const name of ["One", "Two"]) {
    await press(`Delete ${name}`, body);
    await press("Delete?", body);
  }
  await until(() => body.textContent!.includes("You have none yet"));
  await until(() => focused() === "New prompt");
});

test("what another tab saves shows up here", async () => {
  await show();
  const at = Date.now();
  await comesFromElsewhere("setting", "prompts", { at, own: [{ id: "p1", name: "From there", text: "x", place: 0, at }] });
  await until(() => rows()[0] === "From there");
});

// ---- built in ---------------------------------------------------------------

test("a built-in prompt can be hidden, and copied to change it", async () => {
  const [first] = BUILT_IN;
  const { body } = await show();
  const shown = control(`Show ${first.name}`, body)!;
  expect(shown.getAttribute("aria-checked")).toBe("true");
  await press(`Show ${first.name}`, body);
  await until(() => shown.getAttribute("aria-checked") === "false");
  expect(loadPrompts().hidden).toEqual([first.id]);

  await press(`Copy to mine: ${first.name}`, body);
  await until(() => $(".prompt-form"));
  expect(document.activeElement).toBe(field("Name"));
  expect((field("Name") as HTMLInputElement).value).toBe(first.name);
  expect((field("Prompt") as HTMLTextAreaElement).value).toBe(first.text);
  await press(`Show ${first.name}`, body);
  await until(() => shown.getAttribute("aria-checked") === "true");
});

// ---- from the vault ---------------------------------------------------------

const vaultRows = () => $$(".prompt-vault .lib-title").map((x) => x.textContent);

test("a folder of the vault is chosen, and its notes are listed", async () => {
  const { body, engine } = await show();
  await press("Choose folder", body);
  await until(() => $(".prompt-folders"));
  await press(/^Prompts2 notes$/, body);
  await until(() => vaultRows().join() === "Standup,Client [A] #1");
  expect(getSettings().promptFolder).toEqual({ v: "Prompts" });
  expect($(".prompt-folders")).toBeNull();
  await until(() => focused() === "Change folder");
  expect(engine.named("readNote")).toHaveLength(0); // read when chosen, not before
  await press("Stop using it", body);
  await until(() => !$(".prompt-vault"));
  expect(getSettings().promptFolder).toEqual({});
});

test("a prompt folder that was left out or moved is explained, and gives nothing", async () => {
  choosePromptFolder("v", "Prompts");
  leaveOut("v", ["prompts"]);
  const { body } = await show();
  expect((await until(() => $(".settings-body .set-warning"))).textContent).toContain("You left this folder out");
  expect($(".prompt-vault")).toBeNull();
  await press("Change folder", body);
  await until(() => $(".prompt-folders"));
  expect($(".prompt-folders")!.textContent).not.toContain("Prompts");
  await closeApp();

  leaveOut("v", []);
  choosePromptFolder("v", "Moved");
  await show();
  await until(() => $(".settings-body .set-warning")?.textContent?.includes("There are no notes in this folder"));
});

test("a vault without folders says so", async () => {
  const { body } = await show({ notes: { "a.md": NOTES["Prompts/Standup.md"] } });
  await press("Choose folder", body);
  await until(() => body.textContent!.includes("This vault has no folders yet."));
});

// ---- the list behind "/" ----------------------------------------------------

const meta = (path: string): NoteMeta => ({ path, title: path.split("/").pop()!.replace(".md", ""), date: "2026-01-01", modifiedAt: "m", sizeKB: 1, tags: [] });

/** The hook inside a vault whose notes can be changed. */
async function list(paths: string[] | null) {
  const { workspace } = createFakeWorkspace({ notes: NOTES, vaultId: "v" });
  const seen: ReturnType<typeof usePrompts>[] = [];
  let setNotes!: (notes: NoteMeta[] | null) => void;
  const Probe = () => void seen.push(usePrompts());
  function Vault() {
    const [notes, set] = useState<NoteMeta[] | null>(() => paths && paths.map(meta));
    setNotes = set;
    const view: VaultView = { label: "V", status: null, notes, facets: { folders: [], tags: [] }, sync: () => {}, takeOver: () => Promise.reject() };
    return (
      <VaultContext.Provider value={view}>
        <Probe />
      </VaultContext.Provider>
    );
  }
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  await act(async () =>
    root.render(
      <WorkspaceContext.Provider value={workspace}>
        <Vault />
      </WorkspaceContext.Provider>,
    ),
  );
  return {
    engine: workspace.engine,
    now: () => seen.at(-1)!,
    renders: () => seen.length,
    names: () => seen.at(-1)!.prompts.map((p) => p.name),
    set: (next: string[]) => act(async () => setNotes(next.map(meta))),
    act: (work: () => void) => act(async () => work()),
  };
}

test("your own come first, then the vault's, then the built-in ones that show", async () => {
  choosePromptFolder("v", "Prompts");
  choosePromptFolder("another", "Journal");
  addPrompt("Mine", "x");
  showBuiltIn(BUILT_IN[0].id, false);
  const p = await list(null);
  expect(p.names()).toEqual(["Mine", ...BUILT_IN.slice(1).map((b) => b.name)]);
  await p.set(Object.keys(NOTES));
  expect(p.names()).toEqual(["Mine", "Standup", "Client [A] #1", ...BUILT_IN.slice(1).map((b) => b.name)]);
  await p.act(() => leaveOut("v", ["PROMPTS"]));
  expect(p.names()).toEqual(["Mine", ...BUILT_IN.slice(1).map((b) => b.name)]);
});

test("the list stays the same one until something in it changes", async () => {
  choosePromptFolder("v", "Prompts");
  const p = await list(Object.keys(NOTES));
  const first = p.now();
  const renders = p.renders();
  await p.set(Object.keys(NOTES)); // listed again, as after every look at the vault
  await p.act(() => saveSettings({ allowTraining: true }));
  expect(p.renders()).toBeGreaterThan(renders);
  expect(p.now()).toBe(first);
  await p.set(["Prompts/New.md"]);
  expect(p.now().prompts).not.toBe(first.prompts);
  expect(p.now().textOf).toBe(first.textOf);
});

test("a prompt's text is read when it is chosen, without the note's properties", async () => {
  choosePromptFolder("v", "Prompts");
  const p = await list(Object.keys(NOTES));
  const { prompts, textOf } = p.now();
  expect(await textOf(prompts[0])).toBe("What did I finish {{yesterday}}?");
  expect(await textOf(prompts.at(-1)!)).toBe(BUILT_IN.at(-1)!.text);
});

test("a prompt that can't be read says why", async () => {
  choosePromptFolder("v", "Prompts");
  const p = await list(["Prompts/Gone.md", "Prompts/Standup.md"]);
  const { prompts, textOf } = p.now();
  await expect(textOf(prompts[0])).rejects.toThrow('There is no note at "Prompts/Gone.md".');
  const page = (content: string, page = 1, pages = 1, modifiedAt = "m"): NotePage => ({ path: "x", content, page, pages, modifiedAt });
  const read = vi.spyOn(p.engine, "readNote");
  read.mockResolvedValueOnce(page("---\na: b\n---\n\n"));
  await expect(textOf(prompts[1])).rejects.toThrow('"Standup" is empty. Write the prompt in that note first.');

  // several pages, and one edit in between
  read.mockClear();
  read.mockResolvedValueOnce(page("one\n", 1, 2, "a")).mockResolvedValueOnce(page("changed", 2, 2, "b"));
  read.mockResolvedValueOnce(page("new one\n", 1, 2, "b")).mockResolvedValueOnce(page("two", 2, 2, "b"));
  expect(await textOf(prompts[1])).toBe("new one\ntwo");
  expect(read.mock.calls.map((c) => c[1]?.page)).toEqual([undefined, 2, undefined, 2]);

  read.mockClear();
  read.mockImplementation(async (_, o) => page("x".repeat(12_000), o?.page ?? 1, 500));
  await expect(textOf(prompts[1])).rejects.toThrow(/"Standup" is too long for a prompt\. .*link it/);
  expect(read.mock.calls.length).toBeLessThan(2 + (2 * LONGEST_PROMPT) / 12_000 + 1);

  // left out in another tab a moment ago, so this list still has it
  read.mockClear();
  await comesFromElsewhere("setting", "settings", { excluded: { v: ["prompts"] } });
  await expect(textOf(prompts[1])).rejects.toThrow('"Standup" is in a folder you left out');
  expect(read).not.toHaveBeenCalled();
});

test("ten thousand notes in the folder are no trouble", async () => {
  choosePromptFolder("v", "Prompts");
  const began = performance.now();
  const p = await list(Array.from({ length: 10_000 }, (_, i) => `Prompts/${i}.md`));
  expect(p.now().prompts).toHaveLength(10_000 + BUILT_IN.length);
  expect(performance.now() - began).toBeLessThan(2000);
});
