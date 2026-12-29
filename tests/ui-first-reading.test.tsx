// @vitest-environment jsdom
/** What a person sees when they ask while the notes are still being read. */
import { afterEach, beforeEach, expect, test } from "vitest";
import { halfRead } from "./half-read";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, ask, closeApp, MODELS, openApp, press, resetApp, toolCall } from "./ui-app";

beforeEach(resetApp);
afterEach(closeApp);

/** Opens the app, whose start page isn't complete before the notes are read, and asks. */
async function askEarly(name: string, args: object) {
  const half = await halfRead({ start: false });
  const bodies = stubOpenRouter(MODELS, (body) => (body.messages.at(-1).role === "tool" ? sse("done") : toolCall(name, args)));
  void openApp({ prepare: (fake) => void (fake.workspace.engine = half.engine) }).catch(() => {});
  await until(() => $(".composer textarea"));
  await until(() => $(".start")?.textContent?.includes("Reading your notes. You can already type a question."));
  await ask("When does the zebra boat sail?");
  return { ...half, bodies };
}
const step = () => $(".step.running")?.textContent ?? "";

test("the step says that it waits for the notes, and how far that is, and then finds the note", async () => {
  const { goOn, bodies } = await askEarly("search_notes", { query: "zebra boat" });
  await until(() => step().includes("Waiting for your notes to be read, 200 of 251 so far"));
  expect(step()).toContain("Searching for “zebra boat”");
  goOn();
  await until(() => $(".row-assistant .md")?.textContent?.includes("done"));
  expect(JSON.stringify(bodies.at(-1).messages.at(-1))).toContain("Work/Harbour.md");
  expect(document.body.textContent).not.toContain("Waiting for your notes");
});

test("Stop ends the wait", async () => {
  const { goOn, bodies } = await askEarly("find_exact", { text: "zebra" });
  await until(() => step().includes("Waiting for your notes to be read"));
  const asked = bodies.length;
  await press("Stop the answer");
  await until(() => !$(".step.running"));
  expect(document.body.textContent).not.toContain("Waiting for your notes");
  expect(bodies).toHaveLength(asked);
  goOn();
});

test("a step that needs no notes says nothing about them", async () => {
  const { goOn } = await askEarly("about_askvault", {});
  await until(() => $(".row-assistant .md")?.textContent?.includes("done"));
  expect(document.body.textContent).not.toContain("Waiting for your notes");
  goOn();
});
