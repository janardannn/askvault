// @vitest-environment jsdom
/** The slim line in browsers that can't look into the folder again by themselves. */

import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { timeOrDay } from "@/app/lib/format";
import { describeStatus } from "@/app/lib/status-text";
import type { FolderSource } from "@/lib/folder";
import { fileList } from "./chosen-folder";
import { FakeFolder } from "./fake-vault";
import { until } from "./helpers";
import { $, ask, closeApp, control, openApp, press, resetApp } from "./ui-app";
import { stubOpenRouter } from "./helpers";
import { MODELS } from "./ui-app";

const line = () => $(".folder-line");
const at = new Date(2026, 11, 29, 14, 32).getTime();
const chosen = (when = at): FolderSource => ({ kind: "files", name: "Fjord notes", files: [], at: when });
const onFolder = vi.fn(async (_: FolderSource) => {});

async function choose(files: Record<string, string>) {
  const field = $<HTMLInputElement>(".folder-line input[type=file]")!;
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
  await until(() => line()?.textContent?.includes(`Folder from ${timeOrDay(at)}.`));
  await ask("Still here?");
  await until(() => $(".bubble-user"));
  const picker = vi.fn();
  $<HTMLInputElement>(".folder-line input[type=file]")!.click = picker;
  await press("Refresh", line()!);
  expect(picker).toHaveBeenCalledOnce();
  await choose({ "a.md": "alpha", "New.md": "new" });
  await until(() => onFolder.mock.calls.length);
  const [source] = onFolder.mock.calls[0];
  expect(source).toMatchObject({ kind: "files", name: "Fjord notes" });
  expect(source.kind === "files" && source.files.map((f) => f.path).sort()).toEqual(["New.md", "a.md"]);
  expect($(".bubble-user")!.textContent).toBe("Still here?");
});

test("a folder without notes, or one that can't be read, says so there", async () => {
  await openApp({ props: { onFolder }, prepare: (fake) => void (fake.workspace.folder = chosen()) });
  await until(line);
  await choose({ "film.mp4": "x" });
  await until(() => line()!.textContent!.includes("There are no notes in that folder."));
  expect(onFolder).not.toHaveBeenCalled();
  onFolder.mockRejectedValueOnce(new Error("The disk is gone."));
  await choose({ "a.md": "alpha" });
  await until(() => line()!.textContent!.includes("The disk is gone."));
  await choose({ "a.md": "alpha" });
  await until(() => line()!.textContent!.includes("Folder from"));
  expect(control("Refresh", line()!)).toBeTruthy();
});

test("Chrome's folder and the saved copy have no such line", async () => {
  await openApp({ props: { onFolder }, prepare: (fake) => void (fake.workspace.folder = { kind: "handle", handle: new FakeFolder({}).handle }) });
  expect(line()).toBeNull();
  await closeApp();
  await openApp({ props: { onFolder }, prepare: (fake) => void Object.assign(fake.workspace, { folder: chosen(), copy: { at, missing: 0 } }) });
  expect(line()).toBeNull();
});

test("the status doesn't call a chosen folder up to date, since nobody can know", () => {
  const status = { state: "idle" as const, notes: 12, sections: 40, embedded: 0, updatedAt: 1, failed: [] };
  expect(describeStatus(status, { chosen: at })).toEqual({ text: `12 notes, folder from ${timeOrDay(at)}`, short: "12 notes", tone: "ok" });
  expect(describeStatus({ ...status, changed: ["a.md"] }, { chosen: at }).text).toContain("1 changed since");
  expect(timeOrDay(at, at)).toBe("14:32");
  expect(timeOrDay(at, at + 86_400_000)).toBe("29 Dec, 14:32");
});
