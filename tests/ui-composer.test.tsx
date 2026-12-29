// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { putChat } from "@/lib/chats";
import { addPrompt } from "@/lib/prompts";
import { leaveOut } from "@/lib/settings";
import { freeModel, sse, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, control, key, openApp, press, resetApp, type } from "./ui-app";

vi.mock("@/lib/attach/pictures", async (original) => ({
  ...(await original<object>()),
  // jsdom can't open pictures
  readPicture: async (_: Blob, name: string) => {
    if (name.includes("broken")) throw new Error(`"${name}" can't be opened as a picture.`);
    return { url: "data:image/jpeg;base64,QUJD", width: 800, height: 600, tokens: 640 };
  },
}));

const eyes = { architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] } };
const paid = { pricing: { prompt: "0.0000004", completion: "0.0000012" } };
const MODELS = [freeModel("maker/steady", "Maker: Steady", paid), freeModel("maker/eyes", "Maker: Eyes", { ...paid, ...eyes })];
const HARBOUR = "Projects/Harbour app/Harbour app.md";

/* eslint-disable @typescript-eslint/no-explicit-any */
let bodies: any[];
beforeEach(async () => {
  await resetApp();
  vi.useRealTimers();
  bodies = stubOpenRouter(MODELS, () => sse("Done."));
});
afterEach(closeApp);

const open = (opts: Parameters<typeof openApp>[0] = {}) => openApp({ ...opts, props: { pref: "maker/steady", ...opts.props } });
const box = () => $<HTMLTextAreaElement>(".view:not([hidden]) .composer textarea")!;
const composer = () => $(".view:not([hidden]) .composer")!;
const options = () => $$(".link-menu [role=option] .list-main").map((o) => o.textContent);
const groups = () => $$(".link-menu [role=group]").map((g) => g.getAttribute("aria-label"));
const active = () => document.getElementById(box().getAttribute("aria-activedescendant") ?? "")?.querySelector(".list-main")?.textContent;
const chips = () => $$(".composer .link-chip .chip-text").map((c) => c.textContent);
const problems = () => $$(".composer-problems li").map((l) => l.textContent);
const picked = () => box().value.slice(box().selectionStart, box().selectionEnd);
const asked = () => JSON.stringify(bodies.at(-1).messages.filter((m: any) => m.role === "user").at(-1));
const sent = (n = 1) => until(() => bodies.length === n && $$(".row-assistant .md").length === n);
const settled = () => until(() => $(".send-size-text") && !/reading/i.test($(".send-size-text")!.textContent!));
const photo = (name = "Boat.jpg") => new File(["x"], name, { type: "image/jpeg" });

/** Types at the end of what is there, a sign at a time where it matters. */
function write(text: string) {
  box().focus();
  type(box(), box().value + text);
}
/** Types, and takes the first thing on the list. */
async function link(text: string, first: string | RegExp) {
  write(text);
  await until(() => (typeof first === "string" ? options()[0] === first : first.test(options()[0] ?? "")));
  key("Enter", {}, box());
  await until(() => !$(".link-menu"));
}
function give(event: "paste" | "drop" | "dragover", files: File[], text = "") {
  const data = { files, items: [], types: files.length ? ["Files"] : ["text/plain"], getData: (t: string) => (t === "text/plain" ? text : ""), dropEffect: "" };
  const e = new Event(event, { bubbles: true, cancelable: true });
  Object.assign(e, event === "paste" ? { clipboardData: data } : { dataTransfer: data });
  (event === "paste" ? box() : document.body).dispatchEvent(e);
  return e;
}

// ---- the list ---------------------------------------------------------------

test("a note is linked with the keyboard, and the question goes out with its text", async () => {
  await open();
  expect(box().getAttribute("role")).toBe("combobox");
  expect(box().getAttribute("aria-expanded")).toBe("false");
  write("What did we decide in [[harbour app/harb");
  await until(() => options().length === 2);
  expect(box().getAttribute("aria-expanded")).toBe("true");
  expect(document.getElementById(box().getAttribute("aria-controls")!)?.getAttribute("role")).toBe("listbox");
  expect(active()).toBe("Harbour app");
  key("ArrowDown", {}, box());
  await until(() => active() === "Harbour interviews");
  key("ArrowDown", {}, box());
  await until(() => active() === "Harbour app");
  key("ArrowUp", {}, box());
  await until(() => active() === "Harbour interviews");
  key("ArrowUp", {}, box());
  await until(() => active() === "Harbour app");
  key("Tab", {}, box());

  await until(() => chips().length);
  expect(box().value).toBe("What did we decide in [[Harbour app]] ");
  expect(document.activeElement).toBe(box());
  expect($(".link-menu")).toBeNull();
  expect(chips()).toEqual(["Harbour app"]);
  expect([...$$(".token-layer mark")].map((m) => m.textContent)).toEqual(["[[Harbour app]]"]);
  expect(bodies).toHaveLength(0);

  key("Enter", {}, box());
  await sent();
  expect(asked()).toContain("We picked SQLite on the device");
  expect(asked()).toContain("What did we decide in [[Harbour app]]");
  expect(box().value).toBe("");
  expect(chips()).toEqual([]);
});

test("Escape closes the list and leaves the text, and it stays closed", async () => {
  await open();
  write("see [[harb");
  await until(() => $(".link-menu"));
  key("Escape", {}, box());
  await until(() => !$(".link-menu"));
  expect(box().value).toBe("see [[harb");
  write("o");
  await new Promise((r) => setTimeout(r, 60));
  expect($(".link-menu")).toBeNull();
  write(" and [[slee");
  await until(() => options()[0] === "Sleep"); // another sign opens it again
  key("Escape", {}, box());
  await until(() => !$(".link-menu"));
  key("Enter", {}, box());
  await sent();
  expect(asked()).toContain("see [[harbo and [[slee");
});

test("nothing opens while text is composed, for an address or for a Markdown heading", async () => {
  await open();
  box().focus();
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  setter.call(box(), "[[harb");
  box().dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
  await new Promise((r) => setTimeout(r, 40));
  expect($(".link-menu")).toBeNull();
  box().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  await until(() => $(".link-menu"));
  for (const text of ["ann@health", "# ", "# health", "C#health"]) {
    type(box(), text);
    await until(() => !$(".link-menu"));
  }
});

test("@ offers everything in named groups, and a click works", async () => {
  await putChat({ id: "old", title: "Winter plans", createdAt: 1, updatedAt: 1, messages: [{ id: "u", role: "user", parts: [{ type: "text", text: "Where to in winter?" }] }] } as any);
  const fake = await open({ files: { "Pictures/Boat.jpg": "x" } });
  write("about @");
  await until(() => groups().includes("Pictures and PDFs") && groups().includes("Chats"));
  expect(groups()).toEqual(["Recently edited notes", "Folders", "Dates", "Tags", "Chats", "Pictures and PDFs"]);
  expect(options()).toEqual(expect.arrayContaining(["Today", "Last month", "Winter plans", "Boat.jpg"]));
  await press(/^Projects\d/, $(".link-menu")!);
  await until(() => chips().length);
  expect(box().value).toBe("about @Projects ");
  expect(document.activeElement).toBe(box());

  await link("from @last mo", "Last month");
  await link("in @winter", "Winter plans");
  expect(chips()).toEqual(["Projects", "last month", "Winter plans"]);
  await settled();
  expect($$(".composer .link-chip")[0].textContent).toContain("5 notes");
  expect(fake.engine.named("listNotes").some((c) => (c.args[0] as any).folder === "Projects")).toBe(true);
  key("Enter", {}, box());
  await sent();
  expect(asked()).toContain("Where to in winter?");
});

test("[[Note# lists its headings", async () => {
  const { engine } = await open();
  write("[[Harbour app#deci");
  await until(() => options()[0] === "Decisions");
  expect(groups()).toEqual(["Headings in Harbour app"]);
  expect(engine.named("readNote")[0].args[0]).toBe(HARBOUR);
  key("Enter", {}, box());
  await until(() => chips()[0] === "Harbour app, Decisions");
  expect(box().value).toBe("[[Harbour app#Decisions]] ");
});

test("a folder that is left out shows nowhere, in any letter case, and can't be linked by hand", async () => {
  leaveOut("fake", ["health", "Work"]);
  await open({ files: { "health/Scan.pdf": "x", "Boat.jpg": "x" } });
  for (const text of ["[[slee", "@running", "@scan", "[[onboard"]) {
    type(box(), text);
    await new Promise((r) => setTimeout(r, 40));
    expect($(".link-menu"), text).toBeNull();
  }
  type(box(), "@");
  await until(() => options().includes("Boat.jpg"));
  for (const hidden of ["Health", "Sleep", "Work", "Scan.pdf"]) expect(options()).not.toContain(hidden);
  key("Escape", {}, box());
  type(box(), "[[Onboarding]] and [[Rye bread]]");
  await until(() => chips()[0] === "Rye bread");
  expect(chips()).toHaveLength(1);
});

test("the button opens the same list, and takes its sign back when nothing is chosen", async () => {
  await open();
  write("hello");
  await press("Add", composer());
  await press(/^A folder or a date/, composer());
  await until(() => $(".link-menu"));
  expect(box().value).toBe("hello @");
  key("Escape", {}, box());
  await until(() => box().value === "hello ");
  await press("Add", composer());
  await press(/^A folder or a date/, composer());
  await until(() => $(".link-menu"));
  await press(/^Today/, $(".link-menu")!);
  await until(() => chips()[0] === "today");
  expect(box().value).toBe("hello @today ");
});

test("a saved prompt can be added in front of what is there", async () => {
  await open();
  write("the harbour");
  await press("Add", composer());
  await press(/^A saved prompt/, composer());
  await until(() => $(".link-menu"));
  expect(box().value).toBe("/the harbour");
  key("Escape", {}, box());
  await until(() => box().value === "the harbour");
});

test("the button says where the model looks", async () => {
  await open();
  const scope = () => $(".scope-btn")!.textContent;
  const all = /^Looks in: All (\d+) notes$/.exec(scope()!)![1];
  await press(/^Looks in/, composer());
  await press(/^Health/, composer());
  await until(() => /^Looks in: \d+ notes?$/.test(scope()!));
  expect(Number(/\d+/.exec(scope()!)![0])).toBeLessThan(Number(all));
  await press("Look in all notes", composer());
  await until(() => scope() === `Looks in: All ${all} notes`);
});

test("two notes with the same name are told apart in the text", async () => {
  const text = "# Plan";
  await open({ notes: { "Home/Plan.md": { text: `${text}\n\nPaint the hall`, date: "2026-12-02" }, "Work/Plan.md": { text: `${text}\n\nHire Ingrid`, date: "2026-12-01" } } });
  await link("[[plan", "Plan");
  await link("and [[work/pl", "Plan");
  expect(box().value).toBe("[[Home/Plan]] and [[Work/Plan]] ");
  key("Enter", {}, box());
  await sent();
  expect(asked()).toContain("Paint the hall");
  expect(asked()).toContain("Hire Ingrid");
});

test("odd names can be linked, marked and removed", async () => {
  const names = ["Plan [old] #2", 'The "big" one', "\u{1F30A} Sea", "Réunion Zoë".normalize("NFD"), "C# notes"];
  const { engine } = await open({ notes: Object.fromEntries(names.map((n) => [`Odd/${n}.md`, { text: `# x\n\nabout ${n}`, date: "2026-12-01" }])) });
  for (const typed of ["plan [o", 'the "b', "\u{1F30A}", "réunion", "c# n"]) {
    write(`[[${typed}`);
    await until(() => options().length === 1);
    key("Enter", {}, box());
    await until(() => !$(".link-menu"));
  }
  expect(chips()).toEqual(names);
  expect($$(".token-layer mark")).toHaveLength(names.length);
  await settled();
  expect(problems()).toEqual([]);
  expect(new Set(engine.named("readNote").map((c) => c.args[0]))).toEqual(new Set(names.map((n) => `Odd/${n}.md`)));
  for (const name of names) await press(`Remove ${name}`, composer());
  await until(() => !chips().length);
  expect(box().value.trim()).toBe("");
});

test("a chat with the same title as another one is told apart by the one that was chosen last", async () => {
  for (const [id, said] of [["one", "About oak"], ["two", "About pine"]])
    await putChat({ id, title: "Wood", createdAt: 1, updatedAt: id === "two" ? 2 : 1, messages: [{ id: "u", role: "user", parts: [{ type: "text", text: said }] }] } as any);
  await open();
  const take = async (nth: number) => {
    write("@wood");
    await until(() => options().filter((o) => o === "Wood").length === 2);
    $$(".link-menu [role=option]").filter((o) => o.querySelector(".list-main")!.textContent === "Wood")[nth].click();
    await until(() => chips().length === 1 && !$(".link-menu"));
  };
  for (const nth of [0, 1]) {
    await take(nth);
    await press("Remove Wood", composer());
    await until(() => !chips().length);
  }
  await take(0);
  write("which wood?");
  key("Enter", {}, box());
  await sent();
  expect(asked()).toContain("About pine");
  expect(asked()).not.toContain("About oak");
});

// ---- the row above the box ----------------------------------------------------

test("x takes a link out of the row and out of the text, everywhere it is named", async () => {
  await open();
  await link("Compare [[harbour a", "Harbour app");
  write("with #sleep and [[Harbour app]] again");
  await until(() => chips().length === 2);
  key("Escape", {}, box());
  await press("Remove Harbour app", composer());
  await until(() => chips().length === 1);
  expect(box().value).toBe("Compare with #sleep and again");
  expect(chips()).toEqual(["#sleep"]);
  expect(document.activeElement).toBe(box());
});

test("a note opens from its chip, and can bring the notes it links to", async () => {
  await open();
  await link("[[harbour app", "Harbour app");
  await settled();
  const size = $(".chip-size")!.textContent;
  await press("Harbour app", composer());
  await until(() => $(".preview-path")?.textContent === HARBOUR);

  const more = () => control("With the notes Harbour app links to", composer())!;
  expect(more().getAttribute("aria-pressed")).toBe("false");
  more().click();
  await until(() => more().getAttribute("aria-pressed") === "true" && $(".chip-size")!.textContent !== size);
  await press(/tokens,/, composer());
  const dialog = await until(() => $(".preview-dialog"));
  const pieces = $$(".preview-dialog .preview-piece");
  expect(pieces.map((p) => p.querySelector("strong")!.textContent)).toEqual(["Harbour app", "Harbour interviews", "Offline sync"]);
  expect(pieces[1].textContent).toContain("Came with Harbour app, which links to it.");
  expect(dialog.textContent).toContain("goes to the company behind the model");
  await press("Show the text of Offline sync", dialog);
  await until(() => $(".preview-dialog pre")?.textContent?.includes("#"));
});

test("files that are pasted or dropped are added, and refused ones are explained", async () => {
  await open({ props: { pref: "maker/eyes" } });
  write("What is this?");
  expect(give("paste", [], "just words").defaultPrevented).toBe(false);
  expect(give("paste", [photo()]).defaultPrevented).toBe(true);
  await until(() => chips()[0] === "Boat.jpg");
  give("dragover", [photo()]);
  await until(() => composer().classList.contains("dropping"));
  expect(composer().textContent).toContain("Drop to add to your question");
  const twice = photo("Pier.jpg");
  give("drop", [twice, new File(["x"], "Budget.xlsx")]);
  await until(() => chips().length === 2);
  give("drop", [twice]);
  await until(() => !composer().classList.contains("dropping"));
  expect(chips()).toEqual(["Boat.jpg", "Pier.jpg"]);

  give("drop", [new File(["x"], "Budget.xlsx")]);
  await until(() => problems()[0]?.includes("Budget.xlsx"));
  expect(problems()[0]).toContain("Save it as a PDF");
  await settled();
  key("Enter", {}, box());
  await sent();
  expect(asked().match(/data:image\/jpeg;base64/g)).toHaveLength(2);
  expect(chips()).toEqual([]);
  expect(problems()).toEqual([]);
});

// ---- sending ------------------------------------------------------------------

test("only use what I linked is off, goes with one question, and starts again after it", async () => {
  await open();
  expect(control("Only use what I linked", composer())).toBeUndefined();
  await link("[[harbour app", "Harbour app");
  const only = () => composer().querySelector<HTMLInputElement>("[type=checkbox]")!;
  expect(only().checked).toBe(false);
  only().click();
  await until(() => only().checked);
  key("Enter", {}, box());
  await sent();
  expect(asked()).toContain("Use only what the user linked");
  await link("[[harbour app", "Harbour app");
  expect(only().checked).toBe(false);
});

test("the list of what is sent says that a link can't be sent, and what does go is still counted", async () => {
  const notes = { "Home/Plan.md": { text: "# Plan", date: "2026-12-02" }, "Home/Log.md": { text: "# Log", date: "2026-12-01" } } as Record<string, { text: string; date: string }>;
  await open({ notes });
  delete notes["Home/Plan.md"];
  await link("Sum up [[plan", "Plan");
  await settled();
  expect($(".send-size-text")!.textContent).toMatch(/^[\d.]+k tokens, about \$0\.000\d+$/);
  $(".send-size")!.click();
  const rows = () => $$(".preview-sum tbody tr").map((r) => r.textContent);
  await until(() => rows().includes("What you linked, but nothing of it can be sent0"));
  expect($(".preview-dialog")!.textContent).toContain("This can’t be sent");
  key("Escape", {}, document.body);
  await until(() => !$(".preview-dialog"));
  await link("and [[log", "Log");
  await settled();
  $(".send-size")!.click();
  await until(() => rows().some((r) => /^What you linked, 1 piece[1-9]/.test(r!)));
});

test("a link that can't be read keeps the question here, and says why", async () => {
  const notes = { "Home/Plan.md": { text: "# Plan", date: "2026-12-02" }, "Home/Log.md": { text: "# Log", date: "2026-12-01" } } as Record<string, { text: string; date: string }>;
  await open({ notes });
  await link("Sum up [[plan", "Plan");
  await settled();
  delete notes["Home/Plan.md"];
  key("Enter", {}, box());
  await until(() => problems().length);
  expect(problems().join(" ")).toContain('There is no note at "Home/Plan.md".');
  expect(problems().join(" ")).toContain("Nothing was sent.");
  expect($(".chip-why")!.textContent).toContain("can’t be read");
  expect(box().value).toBe("Sum up [[Plan]] ");
  expect(bodies).toHaveLength(0);
  await press("Remove Plan", composer());
  await until(() => !problems().length);
  key("Enter", {}, box());
  await sent();
});

test("while links are read, nothing is sent twice and Escape stops it", async () => {
  let go = () => {};
  const { engine } = await open({
    prepare: ({ workspace }) => {
      const read = workspace.engine.readNote;
      workspace.engine.readNote = async (...args) => {
        await new Promise<void>((r) => (go = r));
        return read(...args);
      };
    },
  });
  await link("Sum up [[harbour app", "Harbour app");
  key("Enter", {}, box());
  await until(() => $(".composer-hint")?.textContent === "Reading what you linked");
  expect(control("Send", composer())).toBeUndefined();
  key("Enter", {}, box());
  key("Escape", {}, box());
  await until(() => control("Send", composer()));
  go();
  await new Promise((r) => setTimeout(r, 60));
  expect(bodies).toHaveLength(0);
  expect(box().value).toBe("Sum up [[Harbour app]] ");

  key("Enter", {}, box());
  key("Enter", {}, box());
  await until(() => {
    go();
    return bodies.length;
  });
  await sent(1);
  expect($$(".row-user")).toHaveLength(1);
  expect(engine.named("readNote").length).toBeGreaterThan(0);
});

test("a model that can't look at pictures doesn't get them", async () => {
  await open();
  write("What is this?");
  give("paste", [photo()]);
  await until(() => $(".composer-blind"));
  key("Enter", {}, box());
  await until(() => problems()[0] === "Nothing was sent, because this model can’t look at pictures.");
  expect(bodies).toHaveLength(0);
  expect(box().value).toBe("What is this?");
  await press("Choose another model", composer());
  await until(() => $("[role=dialog] h3")?.textContent?.includes("Model"));
  key("Escape", {}, document.body);
  await until(() => !$("[role=dialog]"));
  await press("Send without the pictures", composer());
  await sent();
  expect(asked()).not.toContain("data:image");
  expect(chips()).toEqual([]);
});

test("a picture sent right after it was pasted is checked too", async () => {
  await open();
  write("What is this?");
  give("paste", [photo()]);
  await until(() => chips().length);
  key("Enter", {}, box());
  await until(() => problems()[0] === "Nothing was sent, because this model can’t look at pictures.");
  expect(bodies).toHaveLength(0);
});

test("a format is for one question, and only for quick answers", async () => {
  await open();
  await press("Format: Auto", composer());
  await press(/^Table/, $(".format-picker")!);
  await until(() => control("Format: Table", composer()));
  write("Compare the two suppliers");
  key("Enter", {}, box());
  await sent();
  expect(asked()).toContain("Markdown table");
  expect(control("Format: Auto", composer())).toBeTruthy();
  await press("Thorough", composer());
  await until(() => !control("Format: Auto", composer()));
});

// ---- prompts ------------------------------------------------------------------

test("a prompt fills the box, and its blanks are filled in one by one", async () => {
  addPrompt("Compare", "Compare {{first}} with {{second}}, on {{today}}.");
  await open();
  write("/compa");
  await until(() => options()[0] === "Compare");
  key("Enter", {}, box());
  await until(() => picked() === "{{first}}");
  expect(box().value).toMatch(/^Compare \{\{first\}\} with \{\{second\}\}, on (?!\{\{)/);
  key("Tab", {}, box());
  expect(picked()).toBe("{{second}}");
  key("Tab", {}, box());
  expect(picked()).toBe("{{first}}");
  key("Tab", { shiftKey: true }, box());
  expect(picked()).toBe("{{second}}");

  key("Enter", {}, box());
  await until(() => problems()[0] === "Fill in “first” first, or delete it.");
  expect(picked()).toBe("{{first}}");
  key("Enter", {}, box());
  await new Promise((r) => setTimeout(r, 40));
  expect(bodies).toHaveLength(0);
  type(box(), box().value.replace("{{first}}", "tea").replace("{{second}}", "coffee"));
  await until(() => !problems().length);
  key("Enter", {}, box());
  await sent();
  expect(asked()).toContain("Compare tea with coffee");
});

test("{{…}} that was typed by hand is just text", async () => {
  await open();
  write("What does {{title}} do in a template?");
  key("Enter", {}, box());
  await sent();
  expect(asked()).toContain("{{title}}");
});

test("a sign can be typed into a blank", async () => {
  addPrompt("Sum up", "Sum up {{note}} for me");
  await open();
  write("/sum");
  await until(() => options()[0] === "Sum up");
  key("Enter", {}, box());
  await until(() => picked() === "{{note}}");
  box().setRangeText("[[slee", box().selectionStart, box().selectionEnd, "end");
  box().dispatchEvent(new Event("input", { bubbles: true }));
  await until(() => options()[0] === "Sleep");
  key("Enter", {}, box());
  await until(() => chips()[0] === "Sleep");
  expect(box().value).toBe("Sum up [[Sleep]] for me");
});

test("the list of prompts leads to where they are managed", async () => {
  await open();
  write("/manage");
  await until(() => options()[0] === "Manage prompts");
  key("Enter", {}, box());
  await until(() => $("[role=dialog]")?.textContent?.includes("Your prompts"));
  expect(box().value).toBe("");
});

// ---- from elsewhere -------------------------------------------------------------

test("a note added from its own page joins what is typed, once", async () => {
  await open();
  await link("Compare with [[harbour app", "Harbour app");
  await press("Harbour app", composer());
  await until(() => $(".preview-path"));
  $<HTMLButtonElement>(".preview-actions .primary-sm")!.click();
  await until(() => document.activeElement === box());
  expect(chips()).toEqual(["Harbour app"]);
  expect(box().value).toBe("Compare with [[Harbour app]] ");
});

test("editing an earlier question can be called off, and brings back what was typed", async () => {
  await open();
  await link("Sum up [[harbour app", "Harbour app");
  key("Enter", {}, box());
  await sent();
  await link("And [[sleep", "Sleep");
  await press("Edit", $(".row-user")!);
  await until(() => $(".composer-editing"));
  expect($(".composer-editing")!.textContent).toContain("Sending it replaces everything after it.");
  expect(box().value).toBe("Sum up [[Harbour app]]");
  expect(chips()).toEqual(["Harbour app"]);
  await press("Cancel", $(".composer-editing")!);
  await until(() => box().value === "And [[Sleep]] ");
  expect(chips()).toEqual(["Sleep"]);
  expect($(".composer-editing")).toBeNull();

  await press("Edit", $(".row-user")!);
  await until(() => box().value === "Sum up [[Harbour app]]");
  type(box(), "Sum up [[Harbour app]] in one line");
  key("Enter", {}, box());
  await until(() => bodies.length === 2 && $$(".row-user").length === 1 && $$(".row-assistant .md").length === 1);
  expect(asked()).toContain("in one line");
});

// ---- Thorough -------------------------------------------------------------------

test("what is typed and linked survives switching, and Thorough reads the linked notes", async () => {
  const { analysis } = await open({ files: { "Pictures/Boat.jpg": "x" } });
  await link("Decisions in [[harbour app", "Harbour app");
  await link("and #sleep and @boat", "Boat.jpg");
  await press("Thorough", composer());
  await until(() => $(".composer-scope"));
  expect(box().value).toBe("Decisions in [[Harbour app]] and #sleep and @Boat.jpg ");
  expect(chips()).toEqual(["Harbour app", "#sleep", "Boat.jpg"]);
  expect(composer().textContent).toContain("pictures, files, chats and reports you linked aren’t used");
  await press("Ask", composer());
  await until(() => !$(".composer-scope"));
  expect(chips()).toHaveLength(3);
  await press("Thorough", composer());
  await until(() => $(".composer-scope"));
  await press("Find the notes to read", composer());
  await until(() => $(".plan-title")?.textContent === "10 notes you linked");
  await press("Choose notes");
  await until(() => $(".plan-list li"));
  const paths = $$(".plan-list li input").map((i) => i.getAttribute("aria-label"));
  expect(paths).toContain(`Read ${HARBOUR}`);
  expect(paths).toContain("Read Health/Sleep.md");
  expect(paths).toHaveLength(10); // nine have the tag, and the other is linked by name
  expect(analysis.started).toHaveLength(0);
});

test("links without any notes in them can't be read in Thorough", async () => {
  await open();
  await link("What happened @today", "Today");
  await press("Thorough", composer());
  await until(() => $(".composer-scope"));
  await press("Find the notes to read", composer());
  await until(() => problems()[0]?.startsWith("What you linked has no notes in it."));
  expect($(".thorough-answer")).toBeNull();
});
