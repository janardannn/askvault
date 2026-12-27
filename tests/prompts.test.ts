// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";
import { onLocalChange } from "@/lib/db";
import type { NoteMeta } from "@/lib/engine/protocol";
import {
  addPrompt, BUILT_IN, changePrompt, fillBlanks, loadPrompts, LONGEST_PROMPT, mergePrompts, MOST_PROMPTS, movePrompt, nextBlank, ownPrompts, promptsIn, removePrompt,
  savePrompts, showBuiltIn, shownBuiltIn, withoutProperties, type SavedPrompts,
} from "@/lib/prompts";
import { choosePromptFolder, engineConfig, getSettings, promptFolderIn, saveSettings } from "@/lib/settings";
import { isSound } from "@/lib/storage/records";

const KEY = "askvault.prompts.v1";
const names = (s = loadPrompts()) => ownPrompts(s).map((p) => p.name);
const sound = (s: SavedPrompts) => isSound({ kind: "preferences", id: "prompts", at: s.at, data: s });

beforeEach(() => localStorage.clear());

// ---- built in ---------------------------------------------------------------

test("the built-in prompts are complete, and every blank is one that is filled in or explains itself", () => {
  expect(BUILT_IN.length).toBeGreaterThanOrEqual(10);
  expect(BUILT_IN.length).toBeLessThanOrEqual(14);
  expect(new Set(BUILT_IN.map((p) => p.id)).size).toBe(BUILT_IN.length);
  expect(new Set(BUILT_IN.map((p) => p.name)).size).toBe(BUILT_IN.length);
  const left = new Set<string>();
  for (const p of BUILT_IN) {
    expect(p).toMatchObject({ source: "built-in", about: expect.stringMatching(/\S/) });
    expect(p.name + p.about + p.text, p.name).not.toMatch(/[—!]/);
    const filled = fillBlanks(p.text, { today: new Date(2026, 11, 28), note: "[[Roadmap]]" });
    for (let at = 0, b; (b = nextBlank(filled, at)) && b.start >= at; at = b.end) left.add(b.name);
  }
  expect([...left].sort()).toEqual(["other note", "person", "topic"]);
});

// ---- the person's own -------------------------------------------------------

test("a prompt can be added, changed, moved and deleted, and storage hears of each change", () => {
  const heard = vi.fn();
  const off = onLocalChange(heard);
  const a = addPrompt("Plan my day", "What is on for {{today}}?");
  const b = addPrompt("Recipes", "What can I cook?");
  addPrompt("Third", "x");
  expect(a).toEqual({ id: expect.any(String), name: "Plan my day", text: "What is on for {{today}}?", source: "own" });
  movePrompt(b.id, -1);
  expect(names()).toEqual(["Recipes", "Plan my day", "Third"]);
  movePrompt(b.id, -1); // already at the top
  movePrompt("nobody", 1);
  changePrompt(a.id, "Plan", "What now?");
  expect(ownPrompts(loadPrompts())[1]).toMatchObject({ id: a.id, name: "Plan", text: "What now?" });
  removePrompt(b.id);
  expect(names()).toEqual(["Plan", "Third"]);
  expect(heard).toHaveBeenCalledTimes(6);
  expect(sound(loadPrompts())).toBe(true);
  off();
});

test("names are one line, never too long, and get a number when they are taken", () => {
  const text = "x";
  expect(addPrompt("  Weekly\n plan ", text).name).toBe("Weekly plan");
  expect(addPrompt("weekly PLAN", text).name).toBe("weekly PLAN 2");
  expect(addPrompt("Weekly plan", text).name).toBe("Weekly plan 3");
  expect(addPrompt("Cafe\u0301", text).name).toBe("Cafe\u0301");
  expect(addPrompt("Caf\u00e9", text).name).toBe("Caf\u00e9 2");
  expect(addPrompt("", "Where did I\nput the keys?").name).toBe("Where did I put the keys?");
  const long = "🌊".repeat(300);
  for (const end of ["…", "… 2"]) {
    const { name } = addPrompt(long, text);
    expect([...name].length).toBe(80);
    expect(name.endsWith(end)).toBe(true);
    expect(encodeURIComponent(name)).toBeTruthy(); // throws for half a letter
  }
  // a built-in one counts while it shows
  expect(addPrompt(BUILT_IN[0].name, text).name).toBe(`${BUILT_IN[0].name} 2`);
  showBuiltIn(BUILT_IN[1].id, false);
  expect(addPrompt(BUILT_IN[1].name, text).name).toBe(BUILT_IN[1].name);
});

test("keeping its own name isn't a duplicate, and one deleted elsewhere isn't lost while it is changed", () => {
  const p = addPrompt("Plan", "one");
  changePrompt(p.id, "Plan", "two");
  expect(names()).toEqual(["Plan"]);
  const before = loadPrompts().at;
  changePrompt(p.id, "Plan", "two");
  expect(loadPrompts().at).toBe(before);
  removePrompt(p.id);
  changePrompt(p.id, "Plan", "three");
  expect(ownPrompts(loadPrompts())).toMatchObject([{ name: "Plan", text: "three" }]);
});

test("limits say what is wrong and what to do, and change nothing", () => {
  expect(() => addPrompt("Empty", " \n ")).toThrow(/is empty\. Write something/);
  expect(() => addPrompt("Long", "x".repeat(LONGEST_PROMPT + 1))).toThrow(/20,001 characters, and the most is 20,000\. Make it shorter/);
  const p = addPrompt("Fits", "x".repeat(LONGEST_PROMPT));
  expect(() => changePrompt(p.id, "Fits", "")).toThrow(/is empty/);
  for (let i = 1; i < MOST_PROMPTS; i++) addPrompt(`P${i}`, "x");
  expect(() => addPrompt("One more", "x")).toThrow(/already have 200 prompts.*Delete one/);
  expect(loadPrompts().own).toHaveLength(MOST_PROMPTS);
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
  });
  expect(() => changePrompt(p.id, "Fits", "short")).toThrow(/no room left/);
  full.mockRestore();
  expect(ownPrompts(loadPrompts())[0].text).toHaveLength(LONGEST_PROMPT);
});

test("damaged saved prompts never break anything, and the good ones stay", () => {
  for (const odd of ["not json", "null", "7", '"text"', "[]", "[null]", '{"own":5,"removed":"x","hidden":{},"at":"soon"}', '{"own":[null,7,{},{"id":"../x","name":"a","text":"b"},{"id":"a","name":1,"text":"b"}],"at":-4}']) {
    localStorage.setItem(KEY, odd);
    expect(loadPrompts(), odd).toEqual({ at: 0, own: [], removed: [], hidden: [], hiddenAt: 0 });
    expect(shownBuiltIn(loadPrompts())).toEqual(BUILT_IN);
  }
  localStorage.setItem(KEY, JSON.stringify({ own: [null, { id: "a", name: "Good", text: "x" }, { id: "a", name: "Good", text: "x" }, { id: "b" }], hidden: [BUILT_IN[0].id, 4], at: null }));
  expect(names()).toEqual(["Good"]);
  expect(shownBuiltIn(loadPrompts())).toHaveLength(BUILT_IN.length - 1);
  addPrompt("Next", "y");
  expect(names()).toEqual(["Good", "Next"]);
  expect(sound(loadPrompts())).toBe(true);
});

// ---- two browsers -----------------------------------------------------------

/** Does something to a version of the saved prompts, as another browser would. */
function elsewhere(from: SavedPrompts, work: () => void): SavedPrompts {
  const here = loadPrompts();
  savePrompts(from);
  work();
  const there = loadPrompts();
  savePrompts(here);
  return there;
}
const EMPTY: SavedPrompts = { at: 0, own: [], removed: [], hidden: [], hiddenAt: 0 };

test("two versions are put together the same way in either order, and then stay as they are", () => {
  const shared = addPrompt("Shared", "s");
  const gone = addPrompt("Gone", "g");
  const base = loadPrompts();
  const a = elsewhere(base, () => {
    addPrompt("From A", "a");
    removePrompt(gone.id);
    showBuiltIn(BUILT_IN[2].id, false);
  });
  const b = elsewhere(base, () => {
    changePrompt(shared.id, "Shared", "newer");
    addPrompt("From B", "b");
  });
  const [ab, ba] = [mergePrompts(a, b), mergePrompts(b, a)];
  expect({ ...ab, at: 0 }).toEqual({ ...ba, at: 0 });
  expect(names(ab).sort()).toEqual(["From A", "From B", "Shared"]);
  expect(ab.own.find((p) => p.id === shared.id)!.text).toBe("newer");
  expect(ab.hidden).toEqual([BUILT_IN[2].id]);
  expect(ab.at).toBeGreaterThan(Math.max(a.at, b.at));
  expect(sound(ab)).toBe(true);
  for (const old of [a, b, base, EMPTY, ab]) expect(mergePrompts(old, ab)).toEqual(ab);
  // the later of two equal versions keeps its time, so nothing is copied again
  expect(mergePrompts({ ...ab, at: ab.at + 5 }, ab).at).toBe(ab.at + 5);
});

test("a prompt deleted in one browser and changed later in another stays", () => {
  const p = addPrompt("Plan", "one");
  const base = loadPrompts();
  const deleted = elsewhere(base, () => removePrompt(p.id));
  const later = { ...base, at: deleted.at + 9, own: [{ ...base.own[0], text: "two", at: deleted.at + 9 }] };
  expect(mergePrompts(deleted, later).own).toMatchObject([{ text: "two" }]);
  expect(mergePrompts(deleted, base).own).toEqual([]);
});

// ---- from the vault ---------------------------------------------------------

const note = (path: string, title = path.split("/").pop()!.replace(".md", "")): NoteMeta => ({ path, title, date: "2026-01-01", modifiedAt: "", sizeKB: 1, tags: [] });

test("every note in the folder and below is a prompt, whatever the capitals and accents", () => {
  const notes = [note("Prompts/Plan.md", "Plan my day"), note("Prompts/Work/Plan.md"), note("Prompts later/x.md"), note("Prompts.md"), note("Other/Prompts/y.md")];
  expect(promptsIn("Prompts", notes, [])).toEqual([
    { id: "vault:Prompts/Plan.md", name: "Plan my day", about: "Prompts/Plan.md", text: "", source: "vault", path: "Prompts/Plan.md" },
    expect.objectContaining({ name: "Plan", path: "Prompts/Work/Plan.md" }),
  ]);
  expect(promptsIn("Ide\u0301es", [note("ID\u00c9ES/a.md")], [])).toHaveLength(1);
  expect(promptsIn("A (b) [c]", [note("A (b) [c]/a.md")], [])).toHaveLength(1);
  expect(promptsIn("Prompts", [], [])).toEqual([]);
});

test("a folder that is left out gives no prompts, in any letter case", () => {
  const notes = [note("Prompts/a.md"), note("Prompts/Private/b.md")];
  expect(promptsIn("Prompts", notes, ["prompts"])).toEqual([]);
  expect(promptsIn("Prompts", notes, ["PROMPTS/private"]).map((p) => p.path)).toEqual(["Prompts/a.md"]);
});

test("the properties at the top of a note aren't part of the prompt", () => {
  expect(withoutProperties("---\ntags: [a]\n---\nAsk this\n")).toBe("Ask this");
  expect(withoutProperties("\uFEFF---\r\ntags: a\r\n---\r\n\r\nAsk\r\nthis")).toBe("Ask\nthis");
  expect(withoutProperties("---\n---\nAsk")).toBe("Ask");
  expect(withoutProperties("---\na: b\n---")).toBe("");
  expect(withoutProperties("---\nnever closed")).toBe("---\nnever closed");
  expect(withoutProperties("Ask\n---\nmore\n---\nend")).toBe("Ask\n---\nmore\n---\nend");
  expect(withoutProperties("")).toBe("");
});

test("each vault has its own prompt folder, damaged ones count as none, and the engine isn't bothered", () => {
  const before = JSON.stringify(engineConfig(getSettings(), "k", "one"));
  choosePromptFolder("one", "Prompts");
  choosePromptFolder("two", "Other");
  expect(promptFolderIn(getSettings(), "one")).toBe("Prompts");
  expect(JSON.stringify(engineConfig(getSettings(), "k", "one"))).toBe(before);
  choosePromptFolder("one", null);
  expect(getSettings().promptFolder).toEqual({ two: "Other" });
  for (const odd of [null, 5, "x", ["a"], { one: 4 }, { one: "" }, { one: null }]) {
    saveSettings({ promptFolder: odd as never });
    expect(promptFolderIn(getSettings(), "one"), JSON.stringify(odd)).toBeNull();
  }
});

// ---- blanks -----------------------------------------------------------------

const today = new Date(2026, 11, 28, 9, 5, 7); // a Monday
const fill = (text: string, note?: string) => fillBlanks(text, { today, note });

test("days are filled in with their weekday, in any case and with spaces", () => {
  expect(fill("{{today}}, {{ Today }}, {{TODAY}}")).toBe("Monday 2026-12-28, Monday 2026-12-28, Monday 2026-12-28");
  expect(fill("{{yesterday}}")).toBe("Sunday 2026-12-27");
  expect(fill("{{week}}")).toBe("Monday 2026-12-28 to Sunday 2027-01-03");
  expect(fill("{{month}}")).toBe("December 2026");
  const on = (y: number, m: number, d: number) => (text: string) => fillBlanks(text, { today: new Date(y, m, d) });
  expect(on(2027, 0, 1)("{{yesterday}} {{week}}")).toBe("Thursday 2026-12-31 Monday 2026-12-28 to Sunday 2027-01-03");
  expect(on(2027, 0, 3)("{{week}}")).toBe("Monday 2026-12-28 to Sunday 2027-01-03"); // Sunday ends it
  expect(on(2028, 2, 1)("{{yesterday}}")).toBe("Tuesday 2028-02-29");
});

test("the open note is filled in when there is one", () => {
  expect(fill("Summarise {{note}}.", "[[Roadmap]]")).toBe("Summarise [[Roadmap]].");
  expect(fill("Summarise {{note}}.")).toBe("Summarise {{note}}.");
  expect(fill("{{note}} {{Note}}", "[[$& and $1]]")).toBe("[[$& and $1]] [[$& and $1]]");
  // someone who wrote the brackets too still gets one link
  expect(fill("[[{{note}}]] and [[{{note}}#Plan]]", "[[Work/Roadmap]]")).toBe("[[Work/Roadmap]] and [[Work/Roadmap#Plan]]");
});

test("Obsidian's own templates give what they give there", () => {
  expect(fill("{{date}} {{time}}")).toBe("2026-12-28 09:05");
  expect(fill("{{date:YYYY-MM-DD}}")).toBe("2026-12-28");
  expect(fill("{{date:dddd, MMMM Do YYYY}} {{DATE: D.M.YY}} {{time:h:mm a}} {{time:HH:mm:ss}}")).toBe("Monday, December 28th 2026 28.12.26 9:05 am 09:05:07");
  expect(fill("{{date:GGGG-[W]WW}} {{date:[Day] D [of] MMM}} {{yesterday:DD/MM/YYYY}}")).toBe("2026-W53 Day 28 of Dec 27/12/2026");
  expect(fillBlanks("{{date:gggg-[W]ww}} {{date:GGGG-[W]WW}}", { today: new Date(2027, 0, 4) })).toBe("2027-W02 2027-W01");
  for (const [d, end] of [[1, "1st"], [2, "2nd"], [3, "3rd"], [4, "4th"], [11, "11th"], [13, "13th"], [21, "21st"], [30, "30th"]] as const)
    expect(fillBlanks("{{date:Do}}", { today: new Date(2026, 11, d) })).toBe(end);
  expect(fill("{{title}}", "[[Work/Roadmap.md#Plan|the plan]]")).toBe("Roadmap");
  expect(fill("{{title}}")).toBe("{{title}}");
});

test("a day inside a link is only the date, so it leads to the daily note", () => {
  expect(fill("Compare [[{{yesterday}}]] with [[Journal/{{today}}|now]], {{today}}")).toBe("Compare [[2026-12-27]] with [[Journal/2026-12-28|now]], Monday 2026-12-28");
  expect(fill("[[never closed\n{{today}}")).toBe("[[never closed\nMonday 2026-12-28");
});

test("what isn't known stays exactly as it was written", () => {
  for (const text of ["{{topic}}", "{{ Other Note }}", "{{note: which one}}", "{{week:WW}}", "{{date-1d:YYYY}}", "{{}}", "{{ }}", "{today}", "{{to\nday}}", "{{constructor}}", "{{__proto__}}", "", "no blanks"]) expect(fill(text)).toBe(text);
  expect(fill("{{{today}}}")).toBe("{Monday 2026-12-28}");
});

test("the next blank is found from any place, going round to the start", () => {
  const text = "About {{topic}} with {{ a person }} 🙂 {{topic}}";
  const first = nextBlank(text)!;
  expect(first).toEqual({ start: 6, end: 15, name: "topic" });
  const second = nextBlank(text, first.end)!;
  expect(text.slice(second.start, second.end)).toBe("{{ a person }}");
  expect(second.name).toBe("a person");
  const third = nextBlank(text, second.end)!;
  expect(third).toEqual({ start: text.lastIndexOf("{{"), end: text.length, name: "topic" });
  expect(nextBlank(text, third.end)).toEqual(first);
  expect(nextBlank(text, 9999)).toEqual(first);
  expect(nextBlank("{{}} {{ }} { {x} }")).toBeNull();
  expect(nextBlank("")).toBeNull();
});

test("blanks in fenced code are part of the code", () => {
  const code = "```html\n<p>{{today}} {{name}}</p>\n```";
  const text = `Explain {{today}}:\n${code}\nfor {{who}}`;
  expect(fill(text)).toBe(`Explain Monday 2026-12-28:\n${code}\nfor {{who}}`);
  expect(nextBlank(text, 10)!.name).toBe("who");
  expect(fill("~~~\n{{today}}\n```\n{{today}}\n~~~~\n{{date}}")).toBe("~~~\n{{today}}\n```\n{{today}}\n~~~~\n2026-12-28");
  expect(fill("> ```\n> {{today}}\n> ```\n{{date}}")).toBe("> ```\n> {{today}}\n> ```\n2026-12-28");
  expect(fill("```\nnever closed {{today}}")).toBe("```\nnever closed {{today}}");
  // a few words in backticks aren't a block
  expect(fill("`{{date}}` and ```{{date}}```")).toBe("`2026-12-28` and ```2026-12-28```");
});

test("the longest prompt is filled in at once", () => {
  const text = "{{today}} {{topic}} [[a]]\n".repeat(LONGEST_PROMPT / 26);
  const began = performance.now();
  expect(fill(text)).toContain("Monday 2026-12-28 {{topic}}");
  expect(nextBlank(text, text.length)!.start).toBe(0);
  expect(performance.now() - began).toBeLessThan(500);
});
