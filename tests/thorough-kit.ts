/** What the tests of Thorough do in the window, over and over. */
import type { Report } from "@/lib/analysis/types";
import { listChats } from "@/lib/chats";
import { until } from "./helpers";
import { $, $$, eventually, key, press, type } from "./ui-app";

export const SYNC = "Projects/Harbour app/Offline sync.md";
export const QUESTION = "every decision about the harbour app";
export const steady = { props: { pref: "maker/steady" } };

export const front = () => $(".view:not([hidden])")!;
export const box = () => front().querySelector<HTMLTextAreaElement>(".composer textarea")!;
export const cards = () => [...front().querySelectorAll<HTMLElement>(".thorough-answer")];
export const card = () => cards().at(-1)!;
export const title = () => card()?.querySelector(".plan-title")?.textContent ?? "";
export const questions = () => [...front().querySelectorAll(".bubble-user")].map((b) => b.textContent);
/** How many ordinary answers there are. */
export const answers = () => front().querySelectorAll(".row-assistant .md:not(.report-text)").length;
export const listed = () => $$(".plan-list input").map((b) => b.getAttribute("aria-label")!.replace("Read ", ""));
export const tick = (path: string) => $<HTMLInputElement>(`.plan-list input[aria-label="Read ${path}"]`)!;
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const saved = () => eventually(async () => (await listChats())[0]);

/** Asks a question in Thorough, and waits for the plan. */
export async function plan(question = QUESTION) {
  await press("Thorough", front());
  type(box(), question);
  await press("Find the notes to read", front());
  await until(title);
}
export async function choose() {
  await press("Choose notes", card());
  await until(() => $(".to-read .plan-list li"));
}
export async function say(text: string) {
  type(box(), text);
  key("Enter", {}, box());
}
export async function newChat() {
  await press("New chat", $(".sidebar")!);
  await until(() => front().querySelector(".starter"));
}
/** Opens the report below from the sidebar. */
export async function openOld() {
  await press(/^Reports/);
  await press(/^Berths over the years/, $(".sidebar")!);
  await until(() => card());
}

/** A report from before Thorough was in the chat, so no chat has it. */
export const report = (over: Partial<Report> = {}): Report => ({
  id: "old", title: "Berths over the years", question: "How did the berths change?", scope: { kind: "relevant" }, model: "maker/steady", vaultId: "fake", vaultLabel: "Fjord notes", state: "done",
  notes: [{ path: SYNC, hash: "h", status: "read", findings: [{ path: SYNC, claim: "It syncs", quote: "zebra crossing", line: 3 }] }],
  droppedQuotes: 0, markdown: `They grew: "zebra crossing" (${SYNC}:3).`, estimatedCost: 0, cost: 0.02, createdAt: 5, updatedAt: 5, ...over,
});
