import { afterEach, beforeEach, expect, test } from "vitest";
import { makeBackup, readBackup } from "@/lib/backup";
import { deleteChat, getChat, listChats, putChat } from "@/lib/chats";
import { deleteReport, getReport, listReports, putReport } from "@/lib/reports";
import { chatFor } from "@/lib/thorough";
import { allSaved, startDesk, stopDesk, type FakeServer } from "./fake-server";
import { chat, report } from "./storage-samples";

const empty = async () => {
  for (const c of await listChats()) await deleteChat(c.id);
  for (const r of await listReports()) await deleteReport(r.id);
};
let server: FakeServer;
beforeEach(async () => {
  ({ server } = await startDesk());
});
afterEach(stopDesk);
const file = async () => JSON.parse(JSON.stringify(await makeBackup({ withHidden: true })));

test("a chat travels with the report it points to", async () => {
  const r = report();
  await putReport(r);
  await putChat(chatFor(r, "c1"));
  const saved = await file();
  await empty();
  expect(await readBackup(saved)).toEqual({ chats: 1, reports: 1, damaged: 0 });
  expect((await getReport(r.id))?.markdown).toBe(r.markdown);
  expect(await getChat("c1")).not.toBeNull();
  // both were deleted before, and having them back sticks
  await allSaved();
  expect([...server.rows.values()].filter((row) => row.gone)).toEqual([]);
  expect(await readBackup(saved)).toEqual({ chats: 0, reports: 0, damaged: 0 });
});

test("a reading that goes on is saved as paused", async () => {
  await putReport(report({ id: "r1", state: "running" }));
  expect((await file()).reports[0].state).toBe("paused");
  expect((await getReport("r1"))?.state).toBe("running");
});

test("the newer report stays, and one that is being written isn't replaced", async () => {
  await putReport(report({ id: "r1", title: "Mine", updatedAt: 500 }));
  await putReport(report({ id: "r2", title: "Mine", state: "running", updatedAt: 1 }));
  const theirs = { chats: [], reports: [report({ id: "r1", title: "Older", updatedAt: 400 }), report({ id: "r2", title: "Newer", updatedAt: 900 })] };
  expect(await readBackup(theirs)).toMatchObject({ reports: 0 });
  expect((await listReports()).map((r) => r.title)).toEqual(["Mine", "Mine"]);
});

test("damaged reports are counted and never stored, and files with chats alone still work", async () => {
  const bad = [{ ...report(), notes: null }, { ...report(), id: "../x" }, { ...report(), state: "running" }, null, 5];
  expect(await readBackup({ chats: [chat()], reports: [...bad, report({ id: "ok" })] })).toEqual({ chats: 1, reports: 1, damaged: 5 });
  expect((await listReports()).map((r) => r.id)).toEqual(["ok"]);
  expect(await readBackup({ app: "askvault", chats: [chat()] })).toEqual({ chats: 1, reports: 0, damaged: 0 });
  expect(await readBackup([chat()])).toMatchObject({ chats: 1 }); // the first exports were a list
  await expect(readBackup({ notes: [] })).rejects.toThrow();
  await expect(readBackup(null)).rejects.toThrow();
});

test.each([
  ["with an empty message", [null, { id: "m", role: "user", parts: [{ type: "text", text: "Where?" }] }]],
  ["without messages", null],
])("a damaged chat %s next to it doesn't keep a file from bringing a deleted chat back", async (_, messages) => {
  await putChat({ ...chat({ title: "Damaged", updatedAt: 900 }), id: "bad", messages } as never);
  await putChat({ ...chat({ title: "Kitchen plans" }), id: "good" });
  const saved = await file();
  await deleteChat("good");
  expect(await readBackup(saved)).toMatchObject({ chats: 1 });
  expect((await listChats()).map((c) => c.title)).toContain("Kitchen plans");
});
