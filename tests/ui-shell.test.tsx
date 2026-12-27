// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { listChats, putChat } from "@/lib/chats";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, control, key, MODELS, openApp, press, resetApp, type } from "./ui-app";

let bodies: unknown[];
beforeEach(async () => {
  await resetApp();
  bodies = stubOpenRouter(MODELS, () => sse("ok"));
});
afterEach(closeApp);

const openMenu = async () => {
  key("k", { metaKey: true }, window);
  return until(() => $<HTMLInputElement>(".command input"));
};
const chosen = () => $("[role=option][aria-selected=true]")?.textContent ?? "";

test("a vault open in another tab can be taken over here", async () => {
  const { engine } = await openApp({ blocked: true });
  await until(() => $("[role=alertdialog]"));
  expect($(".app")!.hasAttribute("inert")).toBe(true);
  key("k", { metaKey: true }, window);
  key("Escape");
  expect($(".command")).toBeNull();
  expect($("[role=alertdialog]")).toBeTruthy(); // there is nothing to go back to

  await press("Use askvault here");
  await until(() => !$("[role=alertdialog]"));
  expect(engine.named("takeOver")).toHaveLength(1);
  await until(() => $(".starter"));
  expect($(".app")!.hasAttribute("inert")).toBe(false);
});

test("the command menu works from the keyboard alone", async () => {
  await openApp();
  const from = $<HTMLElement>(".composer textarea")!;
  from.focus();
  let input = await openMenu();
  expect(document.activeElement).toBe(input);
  const first = chosen();
  key("ArrowDown");
  await until(() => chosen() !== first);
  key("ArrowUp");
  await until(() => chosen() === first);
  expect(input.getAttribute("aria-activedescendant")).toBe($("[role=option][aria-selected=true]")!.id);

  type(input, "rye bread");
  await until(() => chosen().startsWith("Rye bread"));
  key("Enter");
  await until(() => $(".preview h3")?.textContent === "Rye bread");
  await until(() => document.activeElement?.className === "preview-body");

  from.focus();
  input = await openMenu();
  type(input, "settings storage");
  await until(() => chosen().includes("Storage"));
  key("Enter");
  await until(() => $(".settings-body h3")?.textContent === "Storage");
});

test("Escape closes only the top layer and gives the focus back", async () => {
  await openApp();
  const opener = control("Settings")!;
  opener.focus();
  opener.click();
  await until(() => $(".settings"));
  await openMenu();
  key("Escape");
  await until(() => !$(".command"));
  expect($(".settings")).toBeTruthy();
  key("Escape");
  await until(() => !$(".settings"));
  expect(document.activeElement).toBe(opener);
});

test("Tab stays inside a dialog", async () => {
  await openApp();
  await press("Settings");
  const dialog = await until(() => $(".settings"));
  const items = [...dialog.querySelectorAll<HTMLElement>("button:not([disabled]), input")];
  items.at(-1)!.focus();
  key("Tab");
  expect(document.activeElement).toBe(items[0]);
  key("Tab", { shiftKey: true });
  expect(document.activeElement).toBe(items.at(-1));
});

test("choosing a tag in the sidebar becomes a filter, and choosing it again removes it", async () => {
  await openApp();
  await press(/^Notes \d/);
  await press(/^#docker/, $(".sidebar")!);
  await until(() => $(".composer .chip")?.textContent?.includes("docker"));
  await press(/^#docker/, $(".sidebar")!);
  await until(() => !$(".composer .chip"));
});

const chat = { model: "m", vaultLabel: "Fjord notes", createdAt: 1, messages: [] };

test("chats are grouped, found by name, and deleted only after a second press", async () => {
  await putChat({ ...chat, id: "a", title: "Berth prices", updatedAt: 5, pinned: true });
  await putChat({ ...chat, id: "b", title: "Bread times", updatedAt: Date.now() });
  await openApp();
  const heads = await until(() => ($$(".sidebar .side-head").length === 2 ? $$(".sidebar .side-head") : null));
  expect(heads.map((h) => h.textContent)).toEqual(["Pinned 1", "Today 1"]);

  await press("Delete chat Bread times");
  expect(await listChats()).toHaveLength(2);
  await press("Delete?");
  await until(() => !$(".sidebar")!.textContent!.includes("Bread times"));
  expect((await listChats()).map((c) => c.id)).toEqual(["a"]);

  type($(".side-search input")!, "berth");
  const results = await until(() => $("[aria-label='Search results']"));
  await until(() => results.textContent?.includes("Berth prices"));
  await until(() => results.textContent?.includes("Inside notes")); // one box looks in both
  expect(bodies).toHaveLength(0); // and sends nothing
});

test("a chat brought in by a sync appears by itself", async () => {
  const { storage } = await openApp();
  await putChat({ ...chat, id: "far", title: "From the laptop", updatedAt: Date.now() });
  storage.incoming();
  await until(() => $(".sidebar")?.textContent?.includes("From the laptop"));
});

test("a panel's width can be changed from the keyboard and is remembered", async () => {
  await openApp();
  const line = $("[role=separator]")!;
  const before = Number(line.getAttribute("aria-valuenow"));
  line.focus();
  key("ArrowRight");
  await until(() => Number(line.getAttribute("aria-valuenow")) > before);
  const now = Number(line.getAttribute("aria-valuenow"));
  expect($(".sidebar")!.style.width).toBe(`${now}px`);
  expect(JSON.parse(localStorage.getItem("askvault.layout.v1")!).sidebar).toBe(now);
});

test("an engine problem is explained, and trying again asks Chrome first", async () => {
  const onAllow = vi.fn(async () => true);
  const { engine } = await openApp({ props: { onAllow } });
  engine.setStatus({ state: "error", message: "askvault can no longer read this folder." });
  expect((await until(() => $(".notice-bad"))).textContent).toContain("can no longer read");
  const syncs = engine.named("sync").length;
  await press("Try again");
  await until(() => engine.named("sync").length > syncs);
  expect(onAllow).toHaveBeenCalled();
});
