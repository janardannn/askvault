// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test } from "vitest";
import { FAKE_NOTES } from "./fake-notes";
import type { RunPlan } from "@/lib/analysis/types";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, control, listCompanies, MODELS, openApp, press, resetApp, type } from "./ui-app";

let bodies: unknown[];
beforeEach(async () => {
  await resetApp();
  bodies = stubOpenRouter(MODELS, () => sse("ok"));
});
afterEach(closeApp);

async function review(question = "every decision about the harbour app") {
  await press("New analysis", $(".sidebar")!);
  type(await until(() => $("textarea[aria-label='What do you want to find out?']")), question);
  await press("Review notes");
  await until(() => $(".plan-list li"));
}
const rows = () => $$(".plan-list li");
const sum = () => $(".review-sum")!.textContent!;

test("nothing is read or sent until Start, and removed notes stay out", async () => {
  const { analysis, engine } = await openApp();
  await review();
  const all = rows().length;
  expect(all).toBeGreaterThan(3);
  expect(sum()).toMatch(new RegExp(`^${all} notes, about [\\d,]+ tokens, about \\$|under`));
  expect(sum()).toContain("Steady, made by Maker. OpenRouter picks the company that runs it.");
  expect(analysis.started).toHaveLength(0);
  expect(engine.named("readNote")).toHaveLength(0);
  expect(bodies).toHaveLength(0);

  const box = rows()[0].querySelector("input")!;
  const left = box.getAttribute("aria-label")!.replace("Read ", "");
  box.click();
  await until(() => sum().startsWith(`${all - 1} notes`));
  await press("Start reading");
  await until(() => $(".report"));
  expect(analysis.started).toHaveLength(1);
  expect(analysis.started[0].notes).toHaveLength(all - 1);
  expect(analysis.started[0].notes.map((n) => n.path)).not.toContain(left);
});

test("weaker matches start out of sight and unticked, and can be added", async () => {
  const weak = "Projects/Harbour app/Offline sync.md";
  const { analysis } = await openApp({ maybe: [weak] });
  await review();
  const paths = () => $$(".plan-list input").map((b) => b.getAttribute("aria-label")!.replace("Read ", ""));
  const likely = paths().length;
  expect(paths()).not.toContain(weak);
  expect(($(".plan-sort select") as HTMLSelectElement).value).toBe("match");
  await press("Show 1 weaker match");
  await until(() => rows().length === likely + 1);
  expect(sum()).toContain(`${likely} notes`);
  const box = $(`.plan-list input[aria-label="Read ${weak}"]`) as HTMLInputElement;
  expect(box.checked).toBe(false);
  box.click();
  await until(() => sum().startsWith(`${likely + 1} notes`));
  await press("Start reading");
  await until(() => $(".report"));
  expect(analysis.started[0].notes.map((n) => n.path)).toContain(weak);
});

test("when no note clearly fits, none is ticked and the review says why", async () => {
  await openApp({ maybe: Object.keys(FAKE_NOTES) });
  await review();
  expect($(".review")!.textContent).toContain("none were ticked for you");
  expect($$(".plan-list input").some((b) => (b as HTMLInputElement).checked)).toBe(false);
  expect(control("Start reading")).toBeUndefined(); // it can't be pressed
});

test("filters decide which notes are read", async () => {
  const { analysis } = await openApp();
  await press(/^Notes \d/);
  await press(/^Work/, $(".sidebar")!);
  await press("New analysis", $(".sidebar")!);
  await press("All notes in the filter");
  type($("textarea")!, "what was decided");
  await press("Review notes");
  await until(() => rows().length === 3);
  await press("Start reading");
  await until(() => $(".report"));
  expect(analysis.started[0].scope).toMatchObject({ kind: "filters", filters: { folder: "Work" } });
});

test("an unknown price is said plainly instead of showing zero", async () => {
  await openApp({
    prepare: ({ workspace }) => {
      const { plan } = workspace.analysis;
      workspace.analysis.plan = async (...a): Promise<RunPlan> => ({ ...(await plan(...a)), model: "someone/new", estimatedCost: null });
    },
  });
  await review();
  expect(sum()).toContain("price unknown");
  expect(sum()).not.toContain("$0.00");
});

test("a finished report says what it covers, and its citations open the exact line", async () => {
  await openApp({ failed: ["Projects/Harbour app/Offline sync.md"] });
  await review();
  await press("Start reading");
  const coverage = await until(() => $(".coverage"));
  expect(coverage.textContent).toContain("1 couldn’t be read");
  expect(coverage.textContent).toContain("Offline sync.md: The file couldn't be opened.");
  expect(coverage.textContent).toContain("2 quotes from the model were left out");

  const link = await until(() => $(".report-text .note-link"));
  const line = /, line (\d+)$/.exec(link.title)![1];
  link.click();
  await until(() => $(".preview-where")?.textContent === `Line ${line}`);
});

test("a run that costs more than expected stops, explains itself and can go on", async () => {
  const { analysis } = await openApp({ overspend: true });
  await review();
  await press("Start reading");
  const run = await until(() => $(".run-over-budget"));
  expect(run.textContent).toContain("costing more than expected");
  expect(run.textContent).toMatch(/The estimate was .*, and it has cost/);
  await press("Continue anyway");
  const agree = await until(() => $(".agree"));
  expect(agree.textContent).toMatch(/\d+ notes? .*about [\d,]+ tokens, (about \$|under)/);
  expect(analysis.proceeded).toHaveLength(0);
  await press("Not now", agree);
  await until(() => !$(".agree"));
  expect(analysis.proceeded).toHaveLength(0);

  await press("Continue anyway");
  await press(/^Yes, read/, await until(() => $(".agree")));
  await until(() => analysis.proceeded.length === 1);
  expect(analysis.proceeded[0]).toMatchObject({ step: "resume", needsYes: true });
});

test("the companies that run the model now are named, without promising that it stays that way", async () => {
  listCompanies({ "maker/steady": [["Parasail", "parasail"], ["DeepInfra", "deepinfra/fp32"]] });
  await openApp();
  await review();
  await until(() => sum().includes("OpenRouter runs this model at DeepInfra or Parasail right now, and may use another company later."));
});

const finished = async (opts: Parameters<typeof openApp>[0] = {}) => {
  const fake = await openApp(opts);
  await review();
  await press("Start reading");
  await until(() => $(".coverage"));
  return fake;
};

test("running a report again shows what it reads and costs before anything is sent", async () => {
  const { analysis } = await finished({
    prepare: ({ workspace }) => {
      const { preview } = workspace.analysis;
      workspace.analysis.preview = async (...a) => ({ ...(await preview(...a)), notes: 200, model: "nvidia/super:free", modelChanged: true, tokens: 160_000, estimatedCost: 0.034 });
    },
  });
  await press("Run again");
  const agree = await until(() => $(".agree"));
  expect(agree.textContent).toContain("200 notes");
  expect(agree.textContent).toContain("160,000 tokens");
  expect(agree.textContent).toContain("about $0.03");
  expect(agree.textContent).toContain("Steady can’t be used any more");
  expect(agree.textContent).toContain("Super, made by NVIDIA");
  expect(analysis.proceeded).toHaveLength(0);
  await press("Yes, read 200 notes", agree);
  await until(() => analysis.proceeded.length === 1);
  expect(analysis.proceeded[0]).toMatchObject({ step: "rerun", model: "nvidia/super:free", notes: 200 });
});

test("nothing is asked when it was all agreed to, and a refusal is explained", async () => {
  const { analysis, workspace } = await finished({ failed: ["Projects/Harbour app/Offline sync.md"] });
  await press("Read it again");
  await until(() => analysis.proceeded.length === 1);
  expect(analysis.proceeded[0]).toMatchObject({ step: "retry", notes: 1 });
  await until(() => $(".coverage"));

  workspace.analysis.proceed = async () => {
    throw new Error("There is more to read than you agreed to.");
  };
  await press("Read it again");
  expect((await until(() => $(".report .set-result.bad"))).textContent).toContain("more to read");
});

test("running an unchanged report again says so, instead of seeming to do nothing", async () => {
  const { workspace, engine } = await finished();
  const { preview } = workspace.analysis;
  workspace.analysis.preview = async (...a) => ({ ...(await preview(...a)), notes: 0, tokens: 0, estimatedCost: 0, needsYes: false });
  workspace.analysis.proceed = async () => {};
  const synced = engine.named("sync").length;
  await press("Run again");
  await until(() => $(".report .set-result.ok")?.textContent?.includes("nothing to read again"));
  // a note edited a moment ago is picked up before the preview
  expect(engine.named("sync").length).toBeGreaterThan(synced);
});

test("notes that couldn't be opened are named before the run and in the report", async () => {
  await openApp({ unsure: ["Work/Pricing.md"] });
  await review();
  const before = await until(() => $(".review .unsure"));
  expect(before.textContent).toContain("1 note couldn’t be opened, so it isn’t known whether it belongs here");
  expect(before.textContent).toContain("Work/Pricing.md");
  await press("Start reading");
  const coverage = await until(() => $(".coverage"));
  expect(coverage.className).toContain("partial");
  expect(coverage.textContent).toContain("Work/Pricing.md");
});

test("a folder that couldn't be checked, and notes left out since, are said in the review and the report", async () => {
  const unchecked = "Your folder couldn’t be checked just now, so newer notes may be missing.";
  await openApp({ unchecked, leftOut: 2 });
  await review();
  expect($(".review .unsure")!.textContent).toBe(unchecked);
  await press("Start reading");
  const coverage = await until(() => $(".coverage"));
  expect(coverage.className).toContain("partial");
  expect(coverage.textContent).toContain(unchecked);
  expect(coverage.textContent).toContain("2 notes were taken out, because you have left their folder out since.");
  await press(/^Reports/);
  expect((await until(() => $(".sidebar .state"))).textContent).not.toBe("Done");
});

test("a running report shows its progress and can be paused", async () => {
  await openApp({ pace: 60 });
  await review();
  await press("Start reading");
  await until(() => /[1-9]\d* of/.test($(".run-facts dd")?.textContent ?? ""));
  expect($("[role=progressbar]")!.getAttribute("aria-valuemax")).toBe(String($(".run-facts dd")!.textContent!.split(" of ")[1]));
  await press("Pause");
  await until(() => $(".run-paused"));
  expect(control("Continue")).toBeTruthy();
});
