// @vitest-environment jsdom
/** The card over the chat in browsers that can't look into the folder again by themselves. */

import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AWAY, LARGE_FOR } from "@/app/components/shell/RefreshCard";
import { timeOrDay } from "@/app/lib/format";
import { describeStatus } from "@/app/lib/status-text";
import type { FolderSource } from "@/lib/folder";
import { fileList } from "./chosen-folder";
import { FakeFolder } from "./fake-vault";
import { until } from "./helpers";
import { $, ask, closeApp, control, openApp, press, resetApp } from "./ui-app";
import { stubOpenRouter } from "./helpers";
import { MODELS } from "./ui-app";

const card = () => $(".refresh-card");
const isLarge = () => card()!.classList.contains("large");
const at = new Date(2026, 11, 29, 14, 32).getTime();
const chosen = (when = at): FolderSource => ({ kind: "files", name: "Fjord notes", files: [], at: when });
const onFolder = vi.fn(async (_: FolderSource) => {});

async function choose(files: Record<string, string>) {
  const field = $<HTMLInputElement>(".refresh-card input[type=file]")!;
  Object.defineProperty(field, "files", { value: fileList(files, "Fjord notes").list, configurable: true });
  await act(async () => void field.dispatchEvent(new Event("change", { bubbles: true })));
}

beforeEach(async () => {
  await resetApp();
  onFolder.mockReset().mockResolvedValue();
  stubOpenRouter(MODELS, () => new Response("data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } }));
});
afterEach(async () => {
  await closeApp();
  vi.unstubAllGlobals();
});

test("it says from when the folder is, and Refresh takes it once more with everything still open", async () => {
  await openApp({ props: { onFolder }, prepare: (fake) => void (fake.workspace.folder = chosen()) });
  await until(() => card()?.textContent?.includes(`Your notes are from ${timeOrDay(at)}.`));
  await ask("Still here?");
  await until(() => $(".bubble-user"));
  const picker = vi.fn();
  $<HTMLInputElement>(".refresh-card input[type=file]")!.click = picker;
  await press("Refresh", card()!);
  expect(picker).toHaveBeenCalledOnce();
  await choose({ "a.md": "alpha", "New.md": "new" });
  await until(() => onFolder.mock.calls.length);
  const [source] = onFolder.mock.calls[0];
  expect(source).toMatchObject({ kind: "files", name: "Fjord notes" });
  expect(source.kind === "files" && source.files.map((f) => f.path).sort()).toEqual(["New.md", "a.md"]);
  expect($(".bubble-user")!.textContent).toBe("Still here?");
});

test("it is large at first, then small, and large again for somebody who comes back after a while", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  try {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const go = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
    const send = (type: string) => act(async () => void window.dispatchEvent(new Event(type)));
    await openApp({ props: { onFolder }, prepare: (fake) => void (fake.workspace.folder = chosen()) });
    await until(card);
    expect(isLarge()).toBe(true);
    expect(card()!.textContent).toContain("Added or renamed a note?");
    await go(LARGE_FOR);
    expect(isLarge()).toBe(false);
    expect(card()!.textContent).toContain(`Notes from ${timeOrDay(at)}`);
    expect(control("Refresh", card()!)).toBeTruthy(); // never gone

    await send("blur");
    await go(AWAY - 1);
    await send("focus"); // a glance at something else
    expect(isLarge()).toBe(false);
    await send("blur");
    await go(AWAY);
    await send("focus");
    expect(isLarge()).toBe(true);
    await press("Make this smaller", card()!);
    expect(isLarge()).toBe(false);

    // the browser's window for choosing a folder is no reason to ask for it
    $<HTMLInputElement>(".refresh-card input[type=file]")!.click = () => {};
    await press("Refresh", card()!);
    await send("blur");
    await go(AWAY * 2);
    await send("focus");
    expect(isLarge()).toBe(false);

    // nor does it use up the next time, in a browser that says nothing when that window opens and closes
    for (const end of [() => choose({ "a.md": "alpha" }), () => act(async () => void $(".refresh-card input[type=file]")!.dispatchEvent(new Event("cancel", { bubbles: true })))]) {
      await press("Refresh", card()!);
      await end();
      await until(() => control("Refresh", card()!));
      await send("blur");
      await go(AWAY);
      await send("focus");
      expect(isLarge()).toBe(true);
      await press("Make this smaller", card()!);
    }
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

test("a folder without notes, or one that can't be read, says so there", async () => {
  await openApp({ props: { onFolder }, prepare: (fake) => void (fake.workspace.folder = chosen()) });
  await until(card);
  await choose({ "film.mp4": "x" });
  await until(() => card()!.textContent!.includes("There are no notes in that folder."));
  expect(onFolder).not.toHaveBeenCalled();
  onFolder.mockRejectedValueOnce(new Error("The disk is gone."));
  await choose({ "a.md": "alpha" });
  await until(() => card()!.textContent!.includes("The disk is gone."));
  await choose({ "a.md": "alpha" });
  await until(() => card()!.textContent!.includes("Refreshed"));
  expect(control("Refresh", card()!)).toBeTruthy();
});

test("Chrome's folder and the saved copy have no such card", async () => {
  await openApp({ props: { onFolder }, prepare: (fake) => void (fake.workspace.folder = { kind: "handle", handle: new FakeFolder({}).handle }) });
  expect(card()).toBeNull();
  await closeApp();
  await openApp({ props: { onFolder }, prepare: (fake) => void Object.assign(fake.workspace, { folder: chosen(), copy: { at, missing: 0 } }) });
  expect(card()).toBeNull();
});

test("the status doesn't call a chosen folder up to date, since nobody can know", () => {
  const status = { state: "idle" as const, notes: 12, sections: 40, embedded: 0, updatedAt: 1, failed: [] };
  expect(describeStatus(status, { chosen: at })).toEqual({ text: `12 notes, folder from ${timeOrDay(at)}`, short: "12 notes", tone: "ok" });
  expect(describeStatus({ ...status, changed: ["a.md"] }, { chosen: at }).text).toContain("1 changed since");
  expect(timeOrDay(at, at)).toBe("14:32");
  expect(timeOrDay(at, at + 86_400_000)).toBe("29 Dec, 14:32");
});
