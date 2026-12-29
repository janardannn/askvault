/** Hidden chats: what counts as hidden, and that nothing gives them away. */
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Report } from "@/lib/analysis/types";
import { makeBackup, readBackup } from "@/lib/backup";
import { getChat, putChat, renameChat, saveTurn, setChatHidden, setChatPinned, type StoredChat } from "@/lib/chats";
import { hiddenIn } from "@/lib/hidden";
import { putReport } from "@/lib/reports";
import { startDesk, stopDesk } from "./fake-server";

/* eslint-disable @typescript-eslint/no-explicit-any */
const said = (...reports: string[]) => [
  { id: "m1", role: "user", parts: [{ type: "text", text: "Hello" }] },
  ...reports.map((report, i) => ({ id: `a${i}`, role: "assistant", parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" }, report } }] })),
] as any;
const chat = (id: string, over: Partial<StoredChat> = {}): StoredChat => ({ id, title: `Chat ${id}`, model: "a/b", vaultLabel: "Garden", createdAt: 100, updatedAt: 100, messages: said(), ...over });
const report = (id: string): Report => ({
  id, title: `Report ${id}`, question: "Pricing?", scope: { kind: "notes", paths: [] }, model: "a/b", vaultId: "v", vaultLabel: "Garden", state: "done", notes: [], droppedQuotes: 0, markdown: "Text",
  estimatedCost: 0, cost: 0, createdAt: 100, updatedAt: 100,
} as Report);
const of = ({ chats, reports }: ReturnType<typeof hiddenIn>) => [[...chats].sort(), [...reports].sort()];

beforeEach(async () => void (await startDesk()));
afterEach(() => stopDesk());

test("the reports of a hidden chat are hidden with it, unless another chat shows them", () => {
  const chats = [chat("open", { messages: said("both") }), chat("away", { hidden: true, messages: said("both", "own") })];
  expect(of(hiddenIn(chats))).toEqual([["away"], ["own"]]);
  expect(of(hiddenIn(null))).toEqual([[], []]);
});

test("a report that was edited out of a hidden chat stays hidden", async () => {
  await putChat(chat("c1", { messages: said("r1") }));
  await setChatHidden("c1", true);
  await saveTurn({ id: "c1", messages: said(), model: "a/b", vaultLabel: "Garden" });
  const now = (await getChat("c1"))!;
  expect(now.messages).toHaveLength(1);
  expect(of(hiddenIn([now]))).toEqual([["c1"], ["r1"]]);
});

test("a chat that is open here counts with the reports it has by now", () => {
  expect(of(hiddenIn([chat("c1", { hidden: true })], [{ id: "c1", reports: ["new"] }, { id: "unsaved", reports: [] }]))).toEqual([["c1", "unsaved"], ["new"]]);
});

test("a chat stays hidden through everything that happens to it, until it is shown again", async () => {
  await saveTurn({ id: "c1", messages: said(), model: "a/b", vaultLabel: "Garden", hidden: true });
  expect((await getChat("c1"))!.hidden).toBe(true);
  await saveTurn({ id: "c1", messages: said("r1"), model: "a/b", vaultLabel: "Garden", hidden: false }); // an older tab
  await renameChat("c1", "Another name");
  await setChatPinned("c1", true);
  expect((await getChat("c1"))!.hidden).toBe(true);
  const before = Date.now();
  await setChatHidden("c1", false);
  const now = (await getChat("c1"))!;
  expect(now).not.toHaveProperty("hidden");
  expect(now).not.toHaveProperty("hides");
  expect(now.learnFrom).toBeGreaterThanOrEqual(before); // what was said in there is never learned
});

test("a chat that is hidden already isn't changed by hiding it", async () => {
  await putChat(chat("c1"));
  await setChatHidden("c1", true);
  const { editedAt } = (await getChat("c1"))!;
  await setChatHidden("c1", true);
  expect((await getChat("c1"))!.editedAt).toBe(editedAt);
});

test("an export has them only while their folder is open, and brings them back hidden", async () => {
  await putChat(chat("open"));
  await putChat(chat("away", { hidden: true, messages: said("r1") }));
  await putReport(report("r1"));
  await putReport(report("r2"));
  const without = await makeBackup({ withHidden: false });
  expect([without.chats.map((c: any) => c.id), without.reports.map((r: any) => r.id)]).toEqual([["open"], ["r2"]]);
  expect(JSON.stringify(without)).not.toContain("away");
  const all = await makeBackup({ withHidden: true });
  expect(all.chats).toHaveLength(2);
  await stopDesk();
  await startDesk(); // another, empty database
  expect(await readBackup(JSON.parse(JSON.stringify(all)))).toMatchObject({ chats: 2, reports: 2 });
  expect(await getChat("away")).toMatchObject({ hidden: true });
  expect(await getChat("open")).not.toHaveProperty("hidden");
});
