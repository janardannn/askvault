// @vitest-environment jsdom
import type { UIMessage } from "ai";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ErrorPage } from "@/app/components/ErrorPage";
import type { Report } from "@/lib/analysis/types";
import { listChats, putChat } from "@/lib/chats";
import { listReports, putReport } from "@/lib/reports";
import { comesFromElsewhere } from "./fake-server";
import { sse, stubOpenRouter, until } from "./helpers";
import { $, $$, closeApp, control, eventually, MODELS, openApp, press, resetApp } from "./ui-app";

beforeEach(async () => {
  await resetApp();
  stubOpenRouter(MODELS, () => sse("ok"));
});
afterEach(closeApp);

const chat = { model: "m", vaultLabel: "Fjord notes", createdAt: 1, updatedAt: 1 };
const says = (text: string) => [{ id: "u", role: "user", parts: [{ type: "text", text }] }] as UIMessage[];
/** Looks sound from the outside, but a search result in it is empty. */
const damaged = [
  ...says("where is it?"),
  { id: "a", role: "assistant", parts: [{ type: "tool-search_notes", toolCallId: "t", state: "output-available", input: { query: "x" }, output: [null] }] },
] as unknown as UIMessage[];

test("a chat that can't be shown leaves the rest working, and can be deleted there", async () => {
  await comesFromElsewhere("chat", "bad", { ...chat, id: "bad", title: "Damaged one", messages: damaged }); // what is saved here is always sound
  await putChat({ ...chat, id: "good", title: "Sound one", messages: says("hello there") });
  await openApp();
  await press(/^Damaged one/, $(".sidebar")!);
  const broken = await until(() => $(".broken"));
  expect(broken.textContent).toContain("This chat can’t be shown");

  await press(/^Sound one/, $(".sidebar")!);
  await until(() => $(".view:not([hidden]) .bubble-user")?.textContent === "hello there");
  await press(/^Damaged one/, $(".sidebar")!);
  await press("New chat", $(".sidebar")!); // isn't stuck on it either
  await until(() => $(".view:not([hidden]) .start"));

  await press(/^Damaged one/, $(".sidebar")!);
  const again = await until(() => $(".view:not([hidden]) .broken") ?? $(".view:not([hidden]).broken"));
  await press("Delete this chat", again);
  await press("Yes, delete it", again);
  await until(() => $(".view:not([hidden]) .start"));
  expect((await listChats()).map((c) => c.id)).toEqual(["good"]);
});

const report = (over: object): Report => ({
  id: "r", title: "Report", question: "Q", scope: { kind: "relevant" }, model: "m", vaultId: "fake", vaultLabel: "Fjord notes", state: "done", notes: [],
  droppedQuotes: 0, markdown: "Text", estimatedCost: 0, cost: 0, createdAt: 1, updatedAt: 1, ...over,
}) as Report;

test("a report that can't be shown leaves the rest working, and can be deleted there", async () => {
  const { analysis } = await openApp({
    prepare: ({ analysis }) => {
      analysis.put(report({ id: "bad", title: "Damaged report", notes: [{ path: "a.md", hash: "", status: "read", findings: null }] }));
      analysis.put(report({ id: "good", title: "Sound report" }));
    },
  });
  await press(/^Reports/);
  await press(/^Damaged report/, $(".sidebar")!);
  const broken = await until(() => $(".broken"));
  expect(broken.textContent).toContain("This report can’t be shown");
  await press("Delete this report", broken);
  await press("Yes, delete it", broken);
  await until(() => !$(".broken"));
  expect((await analysis.analysis.list()).map((r) => r.id)).toEqual(["good"]);
  await press(/^Sound report/, $(".sidebar")!);
  await until(() => $(".view:not([hidden]) .coverage"));
});

test("an item in the sidebar that can't be drawn doesn't hide the others", async () => {
  await openApp({
    prepare: ({ analysis }) => {
      analysis.put(report({ id: "bad", title: "Damaged report", notes: null }));
      analysis.put(report({ id: "good", title: "Sound report" }));
    },
  });
  await press(/^Reports/);
  await until(() => control(/^Sound report/, $(".sidebar")!));
  await press("Delete report that can’t be shown", $(".sidebar")!);
  await press("Delete?");
  await until(() => $$(".sidebar .lib-row").length === 1);
});

test("the page for everything else offers another try, and a way to remove what broke it", async () => {
  await putChat({ ...chat, id: "bad", title: { a: 1 } as unknown as string, messages: [] });
  await putReport(report({ id: "r1", title: "Old report" }));
  const retry = vi.fn();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(<ErrorPage error={new Error("Something broke")} onRetry={retry} />);
  await press("Try again");
  expect(retry).toHaveBeenCalledOnce();
  await press(/^Delete a chat or report/);
  await press("Delete chat Untitled chat");
  await press("Delete?");
  await eventually(async () => (await listChats()).length === 0);
  await press("Delete report Old report");
  await press("Delete?");
  await eventually(async () => (await listReports()).length === 0);
  root.unmount();
});
