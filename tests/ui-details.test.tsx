// @vitest-environment jsdom
/** Small things that go wrong without anyone noticing: what a screen reader hears, where the focus goes, what a key closes. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getChat, putChat, type StoredChat } from "@/lib/chats";
import { addPrompt, loadPrompts, ownPrompts } from "@/lib/prompts";
import { FAKE_NOTES } from "./fake-notes";
import { freeModel, sse, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, control, eventually, key, openApp, press, resetApp, type } from "./ui-app";

vi.mock("@/lib/attach/pictures", async (original) => ({
  ...(await original<object>()),
  readPicture: async () => ({ url: "data:image/jpeg;base64,QUJD", width: 800, height: 600, tokens: 640 }),
}));
const PAID = { pricing: { prompt: "0.0000004", completion: "0.0000012" }, reasoning: { supported_efforts: ["high", "low"], default_effort: "low" } };
let bodies: { model: string }[];
let reply: () => Response;
beforeEach(async () => {
  await resetApp();
  reply = () => sse("Done.");
  bodies = stubOpenRouter([freeModel("maker/steady", "Maker: Steady", PAID), freeModel("maker/other", "Maker: Other", PAID)], () => reply()) as typeof bodies;
});
afterEach(closeApp);

const open = (opts: Parameters<typeof openApp>[0] = {}) => openApp({ ...opts, props: { pref: "maker/steady", ...opts.props } });
const box = () => $<HTMLTextAreaElement>(".view:not([hidden]) .composer textarea")!;
const composer = () => $(".view:not([hidden]) .composer")!;
const options = () => $$(".link-menu [role=option] .list-main").map((o) => o.textContent);
const answers = () => $$(".view:not([hidden]) .row-assistant .md").length;
const problems = () => $$(".composer-problems li").map((l) => l.textContent).join(" ");
const pause = () => new Promise((r) => setTimeout(r, 60));
function write(text: string) {
  box().focus();
  type(box(), box().value + text);
}
/** What a screen reader says from now on. */
function hear(): string[] {
  const live = $("[role=status][aria-live=polite].visually-hidden")!;
  const said: string[] = [];
  new MutationObserver(() => live.textContent && said.at(-1) !== live.textContent && said.push(live.textContent)).observe(live, { childList: true, characterData: true, subtree: true });
  return said;
}
async function pasteBoat() {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(e, { clipboardData: { files: [new File(["x"], "Boat.jpg", { type: "image/jpeg" })], items: [], types: ["Files"], getData: () => "" } });
  box().dispatchEvent(e);
  await until(() => $(".composer-blind"));
}
async function openPrompts() {
  await press("Settings");
  await press("Prompts", await until(() => $(".settings-nav")));
  await until(() => $(".settings-body h3")?.textContent === "Prompts");
}
const writePrompt = async (text: string) => {
  await press("New prompt", $(".settings-body")!);
  const area = await until(() => $<HTMLTextAreaElement>(".prompt-form textarea"));
  type(area, text);
  return area;
};

// ---- links
test("after Escape, the next sign still opens its list", async () => {
  await open();
  write("Ask @harb");
  await until(() => $(".link-menu"));
  key("Escape", {}, box());
  await until(() => !$(".link-menu"));
  write("our about [[slee");
  await until(() => $(".link-menu"));
  expect(options().join()).toMatch(/sleep/i);
});

test("after Escape, no sign inside the same words opens it again", async () => {
  await open({ notes: { "People/Call @bob.md": { text: "# x", date: "2026-12-01" }, "People/Bobcat.md": { text: "# y", date: "2026-12-01" } } });
  write("[[Call @bo");
  await until(() => $(".link-menu"));
  key("Escape", {}, box());
  await until(() => !$(".link-menu"));
  write("b");
  await pause();
  expect($(".link-menu")).toBeNull();
});

// ---- pictures and a model that can't look at them
test("“Only use what I linked” isn't dropped with the pictures", async () => {
  await open();
  write("What is this?");
  await pasteBoat();
  $<HTMLInputElement>(".composer-links input[type=checkbox]")!.click();
  await until(() => $<HTMLInputElement>(".composer-links input[type=checkbox]")!.checked);
  await press("Send without the pictures", composer());
  await until(problems);
  expect(problems()).toContain("Untick “Only use what I linked”");
  expect(bodies).toHaveLength(0);
  expect(box().value).toBe("What is this?");
});

test("the list of what is sent says that a picture stays, and sending without it keeps the focus", async () => {
  await open();
  write("What is this?");
  await pasteBoat();
  $(".send-size")!.click();
  const dialog = await until(() => $(".preview-dialog"));
  expect(dialog.textContent).toContain("Not sent, because this model can’t look at pictures.");
  expect(dialog.textContent).toContain("What you linked, but nothing of it can be sent");
  key("Escape", {}, document.body);
  await until(() => !$(".preview-dialog"));
  const send = await until(() => control("Send without the pictures", composer()));
  send.focus();
  send.click();
  await until(() => answers() === 1);
  expect(document.activeElement).toBe(box());
});

// ---- heard
test.each([["", "There was no room left for an answer."], ["Half of the", "This answer isn’t finished."]])("an answer that was cut off after “%s” isn't announced as ready", async (content, heard) => {
  const chunks = [{ delta: { role: "assistant", content } }, { delta: {}, finish_reason: "length" }].map((c) => `data: ${JSON.stringify({ id: "x", model: "m", choices: [{ index: 0, ...c }] })}\n\n`);
  reply = () => new Response(chunks.join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
  await open();
  const said = hear();
  write("What?");
  key("Enter", {}, box());
  await until(() => $(".cut-short"));
  await until(() => said.some((s) => s.includes(heard)));
  expect(said.join()).not.toContain("Answer ready");
});

test("how to leave the blanks of a prompt is said and shown", async () => {
  addPrompt("Compare", "Compare {{first}} with {{second}}.");
  await open();
  const said = hear();
  write("/compa");
  await until(() => options()[0] === "Compare");
  key("Enter", {}, box());
  await until(() => said.some((s) => s.includes("Escape, then Tab, leaves the box")));
  expect($(".composer-hint")!.textContent).toBe("Tab for the next blank, Escape to leave");
  type(box(), "Compare tea with coffee");
  await until(() => $(".composer-hint")!.textContent === "" && $(".send-size"));
});

test("a list without a tick is announced as that", async () => {
  await open({ maybe: Object.keys(FAKE_NOTES) });
  const said = hear();
  await press("Thorough", composer());
  write("read my entry");
  await press("Find the notes to read");
  await until(() => said.some((s) => /It isn’t clear which notes you mean\. \d+ notes? listed, none ticked yet\./.test(s)));
});

// ---- Thorough
test("effort isn't offered where it has no effect, and an earlier question says what happens to it", async () => {
  await open();
  const effort = () => $(".topbar .effort .switcher-trigger");
  expect(effort()).toBeTruthy();
  write("decisions about the harbour app");
  key("Enter", {}, box());
  await until(() => answers() === 1);
  await press("Edit", $(".row-user")!);
  expect((await until(() => $(".composer-editing"))).textContent).toContain("Sending it replaces everything after it.");
  await press("Thorough", composer());
  await until(() => $(".composer-scope"));
  expect(effort()).toBeNull();
  expect($(".composer-editing")!.textContent).toContain("Sending it replaces everything after it.");
});

test("showing the weaker matches moves the focus to the first of them", async () => {
  await open({ maybe: ["Projects/Harbour app/Offline sync.md"] });
  await press("Thorough", composer());
  write("every decision about the harbour app");
  await press("Find the notes to read");
  await press("Choose notes");
  const more = await until(() => control(/weaker match/));
  more.focus();
  more.click();
  await until(() => !control(/weaker match/));
  expect(document.activeElement!.closest("li")?.textContent).toContain("Offline sync");
});

// ---- a prompt that isn't saved yet
test("neither the menu nor a copy closes a prompt that isn't saved", async () => {
  await open();
  await openPrompts();
  key("k", { metaKey: true });
  await until(() => $(".command"));
  key("Escape");
  await until(() => !$(".command"));

  const area = await writePrompt("Long and precious");
  const own = ownPrompts(loadPrompts()).length;
  key("k", { metaKey: true });
  await pause();
  expect($(".command")).toBeNull();
  await press(/^Copy to mine: /);
  await pause();
  expect(ownPrompts(loadPrompts())).toHaveLength(own);
  expect(area.isConnected && area.value).toBe("Long and precious");
  expect($(".prompt-form .set-result")!.textContent).toContain("Save or Cancel");
});

// ---- another device
test.each([{ pref: "maker/other" }, { effort: "high" }])("a chat that is open follows %o from another device", async (chosen) => {
  const base: StoredChat = {
    id: "c1", title: "Berths", model: "maker/steady", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 5,
    messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "berths?" }] }, { id: "a1", role: "assistant", parts: [{ type: "text", text: "Four." }] }],
  };
  await putChat(base);
  const incoming: (() => void)[] = [];
  await open({
    prepare: ({ workspace: { storage } }) => {
      const listen = storage.onIncoming.bind(storage);
      storage.onIncoming = (changed: () => void) => (incoming.push(changed), listen(changed));
    },
  });
  await press(/^Berths/, $(".sidebar")!);
  await until(() => answers() === 1);
  await putChat({ ...base, ...chosen, editedAt: 9 } as StoredChat);
  incoming.forEach((changed) => changed());
  await until(() => ("pref" in chosen ? $(".switcher-own") : $(".topbar .effort .switcher-trigger")?.textContent?.startsWith("High")));
  write("and now?");
  key("Enter", {}, box());
  await until(() => answers() === 2);
  expect(bodies[0].model).toBe("pref" in chosen ? chosen.pref : "maker/steady");
  expect(await eventually(async () => ((await getChat("c1"))!.messages.length === 4 ? getChat("c1") : null))).toMatchObject(chosen);
});

// ---- keys that belong to something smaller
test("Escape in the search for a prompt folder leaves Settings open", async () => {
  const notes = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`Folder ${i}/Note.md`, { text: "# x", date: "2026-12-01" }]));
  await open({ notes });
  await openPrompts();
  await press("Choose folder");
  const search = await until(() => $<HTMLInputElement>(".prompt-folders input"));
  type(search, "Folder 3");
  await until(() => $$(".prompt-folders li").length === 1);
  key("Escape", {}, search);
  await until(() => $$(".prompt-folders li").length === 12);
  key("Escape", {}, search);
  await until(() => !$(".prompt-folders"));
  expect($(".settings-body h3")!.textContent).toBe("Prompts");
  expect(document.activeElement!.textContent).toBe("Choose folder");
});

test("keys that belong to typing Japanese or Chinese don't rename or close anything", async () => {
  await open();
  write("berths?");
  key("Enter", {}, box());
  await until(() => answers() === 1);
  await press("Save as prompt", $(".row-user")!);
  const name = await until(() => $<HTMLInputElement>(".question-save input"));
  key("Escape", { isComposing: true }, name);
  await pause();
  expect(name.isConnected).toBe(true);
  key("Escape", {}, name);
  await until(() => !$(".question-save"));
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("Escape while composing in the folder search", async () => {
  const notes = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`Folder ${i}/Note.md`, { text: "# x", date: "2026-12-01" }]));
  await open({ notes });
  await openPrompts();
  await press("Choose folder");
  const search = await until(() => $<HTMLInputElement>(".prompt-folders input"));
  type(search, "に");
  key("Escape", { isComposing: true }, search);
  await wait(80);
  expect($(".settings")).not.toBeNull();
});

test("Escape after opening the folder list in a vault with few folders", async () => {
  await open({ notes: { "Work/Plan.md": { text: "# x", date: "2026-12-01" }, "Home/List.md": { text: "# y", date: "2026-12-01" } } });
  await openPrompts();
  const b = await until(() => control("Choose folder"));
  b.focus();
  b.click();
  await until(() => $(".prompt-folders"));
  key("Escape");
  await wait(80);
  expect($(".settings")).not.toBeNull();
});

test("a sign dismissed at the start, then sent, then the same sign again", async () => {
  await open();
  write("@harb");
  await until(() => $(".link-menu"));
  key("Escape", {}, box());
  await until(() => !$(".link-menu"));
  write(" what is it?");
  key("Enter", {}, box());
  await until(() => answers() === 1);
  await until(() => box().value === "");
  write("@");
  await wait(150);
  write("harb");
  await wait(150);
  expect($(".link-menu")).not.toBeNull();
});

test("the same with /", async () => {
  await open();
  write("/");
  await until(() => $(".link-menu"));
  key("Escape", {}, box());
  await until(() => !$(".link-menu"));
  write("tmp folder, what is in it?");
  key("Enter", {}, box());
  await until(() => answers() === 1);
  await until(() => box().value === "");
  write("/");
  await wait(150);
  expect($(".link-menu")).not.toBeNull();
});

test("the Add button after a question that started with a dismissed sign", async () => {
  await open();
  write("@harb");
  await until(() => $(".link-menu"));
  key("Escape", {}, box());
  await until(() => !$(".link-menu"));
  write(" what is it?");
  key("Enter", {}, box());
  await until(() => answers() === 1);
  await until(() => box().value === "");
  await press("Add", composer());
  await press(/^A folder or a date/, composer());
  await wait(200);
  expect($(".link-menu")).not.toBeNull();
});

test("unticking after the advice", async () => {
  await open();
  write("What is this?");
  await pasteBoat();
  const only = () => $<HTMLInputElement>(".composer-links input[type=checkbox]")!;
  only().click();
  await until(() => only().checked);
  await press("Send without the pictures", composer());
  await until(problems);
  only().click();
  await until(() => !only().checked);
  await wait(80);
  expect(problems()).toBe("");
});

test("some ticked by hand, then another plan", async () => {
  await open({ maybe: Object.keys(FAKE_NOTES) });
  const said = hear();
  await press("Thorough", composer());
  write("read my entry");
  await press("Find the notes to read");
  await press("Choose notes");
  await until(() => $(".plan-list input"));
  const first = $<HTMLInputElement>(".plan-list input")!;
  first.click();
  await until(() => $(".to-read-foot strong")!.textContent!.startsWith("1 note"));
  said.length = 0;
  // back to all notes and to relevant again
  await press("All notes", $(".to-read")!);
  await until(() => said.some((s) => /to read/.test(s)));
  await press("Look relevant", $(".to-read")!);
  await until(() => said.some((s) => /isn’t clear/.test(s)));
  await until(() => $(".to-read-foot strong"));
  expect(said.at(-1)).not.toContain("none ticked yet");
});

test("an answer in a chat behind is cut off", async () => {
  let go: () => void = () => {};
  const held = new Promise<void>((r) => (go = r));
  const chunks = [{ delta: { role: "assistant", content: "Half of" } }, { delta: {}, finish_reason: "length" }].map((c) => `data: ${JSON.stringify({ id: "x", model: "m", choices: [{ index: 0, ...c }] })}\n\n`);
  reply = () => new Response(new ReadableStream({ async start(c) { const e = new TextEncoder(); c.enqueue(e.encode(chunks[0])); await held; c.enqueue(e.encode(chunks[1] + "data: [DONE]\n\n")); c.close(); } }), { headers: { "content-type": "text/event-stream" } });
  await open();
  write("What?");
  key("Enter", {}, box());
  await until(() => $(".send[aria-label='Stop the answer']"));
  await press("New chat", $(".sidebar")!);
  await until(() => $(".view:not([hidden]) .starter"));
  const said = hear();
  go();
  await until(() => said.length);
  await wait(200);
  expect(said.join()).not.toContain("Ask it to go on"); // the chat in front has no answer at all
});
