// @vitest-environment jsdom
/** Next puts React on `document` itself (node_modules/next/dist/client/app-index.js:30 and 221), not on a div inside body. */
import "fake-indexeddb/auto";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, test } from "vitest";
import { Shell } from "@/app/components/shell/Shell";
import { refreshCatalog } from "@/lib/catalog";
import { createFakeWorkspace } from "./fake-workspace";
import { freeModel, sse, stubOpenRouter, until } from "./helpers";
import { $, $$, control, key, press, resetApp, type } from "./ui-app";

let root: Root | null = null;
beforeEach(async () => {
  await resetApp();
  stubOpenRouter([freeModel("maker/steady", "Maker: Steady")], () => sse("Done."));
});
afterEach(() => { root?.unmount(); root = null; });

async function openLikeNext(notes?: Record<string, { text: string; date: string }>) {
  await refreshCatalog(true);
  const fake = createFakeWorkspace({ notes });
  root = createRoot(document);
  root.render(
    <html lang="en"><body>
      <Shell workspace={fake.workspace} vaultLabel="Fjord notes" secrets={{ openrouter: "sk-or-test" }} onSecrets={() => {}} pref="maker/steady" onPref={() => {}} onLock={() => {}}
        onAllow={async () => true} onChangeVault={async () => {}} onRemoveKey={() => {}} onRemoveAll={async () => {}} />
    </body></html>,
  );
  await until(() => $(".starter"));
}
const pause = () => new Promise((r) => setTimeout(r, 80));

test("Escape in the folder search, with React where Next puts it", async () => {
  await openLikeNext(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`Folder ${i}/Note.md`, { text: "# x", date: "2026-12-01" }])));
  await press("Settings");
  await press("Prompts", await until(() => $(".settings-nav")));
  await press("Choose folder");
  const search = await until(() => $<HTMLInputElement>(".prompt-folders input"));
  type(search, "Folder 3");
  await until(() => $$(".prompt-folders li").length === 1);
  key("Escape", {}, search);
  await pause();
  expect($(".settings")).not.toBeNull();
});

test("control: Escape in the prompt editor stays, with React where Next puts it", async () => {
  await openLikeNext();
  await press("Settings");
  await press("Prompts", await until(() => $(".settings-nav")));
  await press("New prompt", await until(() => $(".settings-body")));
  await until(() => $(".prompt-form"));
  key("Escape", {}, $(".prompt-form input")!);
  await until(() => !$(".prompt-form"));
  expect($(".settings")).not.toBeNull();
});

test("control: everything else works with React there", async () => {
  await openLikeNext();
  key("k", { metaKey: true });
  await until(() => $(".command"));
  key("Escape");
  await until(() => !$(".command"));
  expect(control("Settings")).toBeTruthy();
});
