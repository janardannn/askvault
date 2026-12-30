// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { loadAgentConfig, saveAgentConfig } from "@/lib/agent-config";
import { listChats, putChat } from "@/lib/chats";
import { desk } from "@/lib/desk";
import { allSaved, comesFromElsewhere, serverInUse } from "./fake-server";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, ask, closeApp, control, key, MODELS, openApp, press, resetApp, type } from "./ui-app";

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
  type(input, "settings database");
  await until(() => chosen().includes("Database"));
  key("Enter");
  await until(() => $(".settings-body h3")?.textContent === "Your database");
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

test("the row of a chat names another vault, and says nothing about one that was asked without notes", async () => {
  await putChat({ ...chat, id: "here", title: "Here", updatedAt: Date.now() });
  await putChat({ ...chat, id: "there", title: "There", updatedAt: Date.now(), vaultLabel: "Work notes" });
  await putChat({ ...chat, id: "without", title: "Without", updatedAt: Date.now(), vaultLabel: "" });
  await openApp();
  await until(() => $$(".sidebar .lib-row").length === 3);
  const said = (title: string) => $$(".sidebar .lib-row").find((r) => r.textContent!.startsWith(title))!.textContent!;
  expect(said("Here")).toMatch(/just now$/);
  expect(said("There")).toMatch(/just now, Work notes$/);
  expect(said("Without")).toMatch(/just now$/);
});

test("a chat from another browser appears by itself", async () => {
  await openApp();
  await comesFromElsewhere("chat", "far", { ...chat, id: "far", title: "From the laptop", updatedAt: Date.now() });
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

test("the two sides leave the chat its room in a small window, and follow the pointer at once", async () => {
  localStorage.setItem("askvault.layout.v1", JSON.stringify({ sidebar: 420, panel: 640, panelOpen: true }));
  const large = window.innerWidth;
  const resize = (width: number) => {
    Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
    window.dispatchEvent(new Event("resize"));
  };
  resize(1600);
  await openApp();
  const widths = () => [$(".sidebar")!, $(".side-panel")!].map((el) => parseInt(el.style.width));
  await until(() => $(".side-panel"));
  expect(widths()).toEqual([420, 640]);
  resize(1000);
  await until(() => widths()[1] < 640);
  expect(widths()).toEqual([280, 420]);
  const line = $("[role=separator][aria-label='Side panel width']")!;
  expect([line.getAttribute("aria-valuenow"), line.getAttribute("aria-valuemax")]).toEqual(["420", "420"]);
  line.focus();
  key("ArrowRight"); // narrower
  await until(() => widths()[1] === 396);
  resize(1600);
  await until(() => widths()[0] === 420); // as it was left there
  expect(widths()).toEqual([420, 396]);
  resize(large);
});

test("a lost folder is explained, and trying again asks Chrome first", async () => {
  const onAllow = vi.fn(async () => true);
  const { engine } = await openApp({ props: { onAllow } });
  engine.setStatus({ state: "error", problem: "folder", message: "askvault can no longer read this folder." });
  const notice = await until(() => $(".notice-bad"));
  expect(notice.textContent).toContain("can no longer read");
  expect(control("Choose the folder again", notice)).toBeTruthy();
  const syncs = engine.named("sync").length;
  await press("Try again");
  await until(() => engine.named("sync").length > syncs);
  expect(onAllow).toHaveBeenCalled();
});

test("a problem with the key, credit or provider leads to the settings that fix it", async () => {
  const onAllow = vi.fn(async () => true);
  const { engine } = await openApp({ props: { onAllow } });
  const shown = async (problem: "key" | "credit" | "provider" | "network", message: string) => {
    engine.setStatus({ state: "error", problem, message, notes: 28 });
    return until(() => ($(".notice-bad")?.textContent?.includes(message) ? $(".notice-bad") : null));
  };
  for (const [problem, button, heading] of [
    ["key", "Open key settings", "OpenRouter key"],
    ["credit", "Open key settings", "OpenRouter key"],
    ["provider", "Open search settings", "Search"],
  ] as const) {
    const notice = await shown(problem, `A ${problem} problem.`);
    expect(notice.textContent).not.toMatch(/keep asking|folder/i);
    await press(button, notice);
    await until(() => $(".settings-body h3")?.textContent === heading);
    key("Escape");
    await until(() => !$(".settings"));
  }
  // the folder is fine, so Chrome isn't asked about it
  const syncs = engine.named("sync").length;
  await press("Try again", await shown("network", "No connection."));
  await until(() => engine.named("sync").length > syncs);
  expect(onAllow).not.toHaveBeenCalled();
});

test("assistant preferences from another device are used and shown at once, and a change adds to them", async () => {
  await openApp();
  await press("Settings");
  await press("Assistant", await until(() => $(".settings-nav")));
  const box = await until(() => $<HTMLTextAreaElement>("textarea[aria-label='Extra instructions']"));
  await comesFromElsewhere("setting", "assistant", { presets: ["terse"], custom: "Always answer in Hindi" });
  await until(() => box.value === "Always answer in Hindi");

  let told = 0;
  const off = desk().onChange(() => told++);
  await press("Backlink-aware");
  off();
  expect(loadAgentConfig()).toEqual({ presets: ["terse", "backlinks"], custom: "Always answer in Hindi" });
  expect(told).toBe(1);
  await allSaved();
  expect(serverInUse().data("setting", "assistant")).toEqual(loadAgentConfig());

  key("Escape");
  await until(() => !$(".settings"));
  await ask("anything");
  await until(() => bodies.length);
  expect(JSON.stringify(bodies[0])).toContain("Always answer in Hindi");
});

test("opening an old chat goes back to asking, also after Thorough was chosen", async () => {
  await putChat({ ...chat, id: "a", title: "Berth prices", updatedAt: 5 });
  await openApp();
  await press("Thorough");
  await until(() => $("textarea[aria-label='What do you want to find out?']"));
  await press(/^Berth prices/, $(".sidebar")!);
  await until(() => !$("textarea[aria-label='What do you want to find out?']"));
});

test("the cost of a chat says in its details what was reused, not in its label", async () => {
  const answer = (usage: object, i: number) => [
    { id: `q${i}`, role: "user", parts: [{ type: "text", text: "And?" }] },
    { id: `a${i}`, role: "assistant", metadata: { usage }, parts: [{ type: "text", text: "Yes." }] },
  ];
  const paid = { input: 13_500, output: 90, cost: 0.03 };
  const messages = [{ ...paid, cached: 8400 }, { ...paid, cached: 600 }, { ...paid, cost: 0, cached: 500 }].flatMap(answer) as never[];
  await putChat({ ...chat, id: "a", title: "Berth prices", updatedAt: 5, messages });
  await putChat({ ...chat, id: "b", title: "Bread times", updatedAt: 6, messages: answer(paid, 9) as never[] });
  await openApp();
  await press(/^Berth prices/, $(".sidebar")!);
  const cost = await until(() => ($(".cost")?.textContent?.includes("$0.06") ? $(".cost") : null));
  expect(cost.title).toBe("3 answers, 40,500 tokens in, 270 out. The provider still had 9,000 of the tokens in from earlier steps, so they cost less.");
  expect(cost.textContent).toBe("This chat has cost $0.06");
  await press(/^Bread times/, $(".sidebar")!);
  await until(() => $(".cost")?.title === "1 answer, 13,500 tokens in, 90 out.");
});

test("the About panel says what is done about quotes, reused tokens and a second model", async () => {
  await openApp();
  type(await openMenu(), "about");
  await until(() => chosen().includes("About"));
  key("Enter");
  const text = (await until(() => $(".about-panel"))).textContent!;
  for (const part of ["Quotes are checked", "text they still hold", "second model", "off until you agree", "npm run eval"]) expect(text).toContain(part);
});
