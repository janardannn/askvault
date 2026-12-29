/** Readings and the server: one that goes on in another browser, and saving that is slow, refused or lost. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { isLocked } from "@/lib/analysis/lock";
import type { Report } from "@/lib/analysis/types";
import { getReport } from "@/lib/reports";
import { desk } from "@/lib/desk";
import { nextEdit } from "@/lib/records";
import { careful, decisions, freshStart, go, notesEngine, open, pathIn, readCount, run, scriptedModel, settled, when } from "./analysis-fakes";
import { allSaved, serverInUse, startDesk, stopDesk, type FakeServer } from "./fake-server";

let server: FakeServer;
beforeEach(async () => {
  await freshStart({ id: "a/free:free" });
  server = serverInUse();
});
afterEach(async () => {
  vi.useRealTimers();
  await stopDesk();
});

const MINUTE = 60_000;
const rows = (what: "report" | "progress") => server.saves.filter((s) => s.kind === what);

/** A model that stops for a moment before this note, so that something can happen meanwhile. */
function pausingAt(nth: number) {
  let reached!: () => void;
  let goOn!: () => void;
  const here = new Promise<void>((r) => (reached = r));
  const wait = new Promise<void>((r) => (goOn = r));
  const model = scriptedModel(async (req, n) => {
    if (n === nth) {
      reached();
      await wait;
    }
    return careful(req);
  });
  return { ...model, here, goOn };
}

/** A reading that was stopped halfway in another browser, with some of its notes read. */
async function halfway(over: Partial<Report> = {}, at = server.clock() - 10 * MINUTE) {
  const model = scriptedModel();
  const analysis = open(notesEngine(decisions(6)), async (req) => {
    if (model.requests.length >= 3) await analysis.pause(id);
    return model.ask(req);
  });
  let id = "";
  id = await analysis.start(await analysis.plan("What was decided?", { kind: "filters", filters: {} }));
  await settled(analysis, id);
  await allSaved();
  const report = { ...server.data("report", id), ...over } as Report;
  const progress = server.data("progress", id);
  // as another browser would have left it
  await startDesk();
  server = serverInUse();
  server.put("progress", id, progress, at);
  server.put("report", id, report, at);
  await startDesk(server);
  return { id, report, read: report.notes.filter((n) => n.status === "read").map((n) => n.path) };
}

test("a reading that goes on in another browser is left alone", async () => {
  const { id } = await halfway({ state: "running" }, server.clock() - 60_000);
  const { ask, requests } = scriptedModel();
  const analysis = open(notesEngine(decisions(6)), ask);
  expect((await analysis.list())[0].state).toBe("running");
  await expect(analysis.preview(id, "resume")).rejects.toThrow(/another tab or browser/);
  await expect(analysis.pause(id)).rejects.toThrow(/another tab or browser/);
  await expect(analysis.remove(id)).rejects.toThrow(/another tab or browser/);
  await allSaved();
  expect(requests).toEqual([]);
  expect(server.saves).toEqual([]);
});

test("one that has said nothing for 90 seconds is paused, and goes on here without paying again", async () => {
  const { id, read } = await halfway({ state: "running" }, server.clock() - 91_000);
  expect(read.length).toBeGreaterThan(0);
  const { ask, of } = scriptedModel();
  const analysis = open(notesEngine(decisions(6)), ask);
  expect((await analysis.get(id))!.state).toBe("paused");
  await go(analysis, id, "resume");
  const report = await settled(analysis, id);
  expect(report).toMatchObject({ state: "done" });
  expect(readCount(report)).toBe(6);
  expect(of("read").map(pathIn).filter((p) => read.includes(p))).toEqual([]);
});

test("the server's clock decides, not the one of this computer", async () => {
  server.clock = () => Date.now() + 3 * 60 * MINUTE;
  const offset = server.clock;
  const { id } = await halfway({ state: "running" }, offset() - 30_000);
  server.clock = offset;
  await startDesk(server);
  const analysis = open(notesEngine(decisions(6)), scriptedModel().ask);
  expect((await analysis.get(id))!.state).toBe("running");
});

test("a reading that this browser has old news of isn't paused elsewhere", async () => {
  const { id, report } = await halfway({ state: "running" }, server.clock() - 5 * MINUTE);
  await desk().loaded("report");
  const news = { ...report, state: "running", updatedAt: Date.now() + 1000 };
  server.put("report", id, news); // it has only been slow
  const analysis = open(notesEngine(decisions(6)), scriptedModel().ask);
  await analysis.list();
  await allSaved();
  expect(server.data("report", id)).toEqual(news);
  expect((await analysis.get(id))!.state).toBe("running");
});

test("nothing is read when the progress can't be loaded", async () => {
  const { id } = await halfway();
  const { ask, requests } = scriptedModel();
  const analysis = open(notesEngine(decisions(6)), ask);
  server.withheld.add(`progress/${id}`);
  await expect(go(analysis, id, "resume")).rejects.toThrow("didn't load");
  server.withheld.clear();
  server.damaged.add(`progress/${id}`);
  await expect(go(analysis, id, "resume")).rejects.toThrow("damaged");
  server.damaged.clear();
  expect(requests).toEqual([]);
  expect((await getReport(id))!.state).toBe("paused");
  expect(await isLocked(id)).toBe(false);
});

test("Continue looks at the server first, so what another browser read meanwhile isn't read again", async () => {
  const { id, report } = await halfway();
  const { ask, requests } = scriptedModel();
  const analysis = open(notesEngine(decisions(6)), ask);
  const agreed = await analysis.preview(id, "resume");
  const other = scriptedModel();
  const all = await run(open(notesEngine(decisions(6)), other.ask));
  server.put("report", id, { ...all, id, title: report.title });
  await analysis.proceed(id, agreed).catch(() => {});
  expect(requests).toEqual([]);
  expect((await analysis.get(id))!.state).toBe("done");
});

test("when two browsers continue at once, one of them does the reading", async () => {
  const { id, report } = await halfway();
  const { ask, requests } = scriptedModel();
  const analysis = open(notesEngine(decisions(6)), ask);
  const agreed = await analysis.preview(id, "resume");
  const save = server.remote.save;
  server.remote.save = async (s) => {
    server.remote.save = save;
    server.put("report", id, { ...report, state: "running", by: "the other one", updatedAt: nextEdit(report.updatedAt) });
    return save(s);
  };
  await expect(analysis.proceed(id, agreed)).rejects.toThrow(/another tab or browser/);
  await allSaved();
  expect(requests).toEqual([]);
  expect(server.data("report", id)).toMatchObject({ state: "running", by: "the other one" });
  expect(await isLocked(id)).toBe(false);
});

test("a reading that can't be saved stops with a sentence, and nothing that was paid for is lost", async () => {
  const model = pausingAt(4);
  const fake = notesEngine(decisions(20));
  const analysis = open(fake, model.ask);
  const id = await analysis.start(await analysis.plan("What was decided?", { kind: "filters", filters: {} }));
  await model.here;
  server.problem = "signed-out";
  model.goOn();
  const stopped = await when(analysis, id, (r) => r.state !== "running");
  expect(stopped).toMatchObject({ state: "paused", error: expect.stringMatching(/couldn't be saved.*Made up: signed-out/) });
  await vi.waitFor(async () => expect(await isLocked(id)).toBe(false));
  const paid = model.requests.length;
  expect(paid).toBeLessThan(20);

  server.problem = null;
  desk().retry();
  await allSaved();
  expect(server.data("report", id)).toMatchObject({ state: "paused" });
  await go(analysis, id, "resume");
  expect((await settled(analysis, id)).state).toBe("done");
  const read = model.of("read").map(pathIn);
  expect(new Set(read).size).toBe(read.length);
});

test("while the database is away a reading waits, and then goes on by itself", async () => {
  const model = pausingAt(4);
  const analysis = open(notesEngine(decisions(30)), model.ask);
  const id = await analysis.start(await analysis.plan("What was decided?", { kind: "filters", filters: {} }));
  await model.here;
  server.problem = "database";
  model.goOn();
  await vi.waitFor(() => expect(desk().unsaved().code).toBe("database"));
  await new Promise((r) => setTimeout(r, 30));
  const asked = model.requests.length;
  expect(asked).toBeLessThan(20);
  await new Promise((r) => setTimeout(r, 30));
  expect(model.requests).toHaveLength(asked); // nothing more is spent meanwhile
  server.problem = null;
  expect((await settled(analysis, id)).state).toBe("done");
  const read = model.of("read").map(pathIn);
  expect([read.length, new Set(read).size]).toEqual([30, 30]);
});

test("it can be paused without a connection", async () => {
  const model = pausingAt(3);
  const analysis = open(notesEngine(decisions(20)), model.ask);
  const id = await analysis.start(await analysis.plan("What was decided?", { kind: "filters", filters: {} }));
  await model.here;
  server.offline = true;
  await analysis.pause(id);
  expect((await analysis.get(id))!.state).toBe("paused");
  model.goOn();
  server.offline = false;
  await settled(analysis, id);
  await allSaved();
  expect(server.data("report", id).state).toBe("paused");
});

test("a reading that was taken over while this computer slept stops here, and leaves the other alone", async () => {
  const model = pausingAt(3);
  const analysis = open(notesEngine(decisions(20)), model.ask);
  const id = await analysis.start(await analysis.plan("What was decided?", { kind: "filters", filters: {} }));
  await model.here;
  await allSaved().catch(() => {});
  const theirs = { ...server.data("report", id), by: "the other one", title: "Theirs", updatedAt: Date.now() + 5000 };
  server.put("report", id, theirs);
  model.goOn();
  await vi.waitFor(async () => expect(await isLocked(id)).toBe(false));
  await allSaved();
  expect(server.data("report", id)).toEqual(theirs);
  expect(model.requests.length).toBeLessThan(20);
  expect(await analysis.get(id)).toMatchObject({ title: "Theirs", state: "running" });
});

test("a report deleted in another browser stays deleted, and its reading stops", async () => {
  const model = pausingAt(3);
  const analysis = open(notesEngine(decisions(20)), model.ask);
  const id = await analysis.start(await analysis.plan("What was decided?", { kind: "filters", filters: {} }));
  await model.here;
  await vi.waitFor(() => expect(server.ids("report")).toEqual([id]));
  server.delete("report", id);
  server.delete("progress", id);
  model.goOn();
  await vi.waitFor(async () => expect(await isLocked(id)).toBe(false));
  await allSaved();
  expect(await analysis.get(id)).toBeNull();
  expect([...server.ids("report"), ...server.ids("progress")]).toEqual([]);
  expect(model.requests.length).toBeLessThan(20);
});

test("a new name given in another browser stays while the reading goes on", async () => {
  const model = pausingAt(3);
  const analysis = open(notesEngine(decisions(8)), model.ask);
  const id = await analysis.start(await analysis.plan("What was decided?", { kind: "filters", filters: {} }));
  await model.here;
  await vi.waitFor(() => expect(server.ids("report")).toEqual([id]));
  const now = server.data("report", id);
  server.put("report", id, { ...now, title: "Decisions", updatedAt: now.updatedAt + 1 });
  model.goOn();
  expect(await settled(analysis, id)).toMatchObject({ state: "done", title: "Decisions" });
  await allSaved();
  expect(server.data("report", id)).toMatchObject({ state: "done", title: "Decisions" });
});

test("a long step still says every 30 seconds that it goes on", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const model = pausingAt(1);
  const analysis = open(notesEngine(decisions(1)), model.ask);
  const id = await analysis.start(await analysis.plan("What was decided?", { kind: "filters", filters: {} }));
  await model.here;
  await allSaved();
  const before = rows("report").length;
  vi.advanceTimersByTime(30_000);
  await vi.waitFor(() => expect(rows("report").length).toBe(before + 1));
  await allSaved();
  vi.advanceTimersByTime(30_000);
  await vi.waitFor(() => expect(rows("report").length).toBe(before + 2));
  model.goOn();
  await settled(analysis, id);
  await allSaved();
  const after = server.saves.length;
  vi.advanceTimersByTime(120_000);
  await allSaved();
  expect(server.saves).toHaveLength(after);
});

test("deleting a report takes its progress along", async () => {
  const analysis = open(notesEngine(decisions(2)), scriptedModel().ask);
  const { id } = await run(analysis);
  await allSaved();
  expect(server.ids("progress")).toEqual([id]);
  await analysis.remove(id);
  await allSaved();
  expect([...server.ids("report"), ...server.ids("progress")]).toEqual([]);
});

test("a report about another vault of this person is known by the list of vaults", async () => {
  server.put("vault", "v2", { id: "v2", name: "Garden" });
  await startDesk(server);
  const analysis = open(notesEngine(decisions(1)), scriptedModel().ask);
  expect([await analysis.isOtherVault("v1"), await analysis.isOtherVault("v2"), await analysis.isOtherVault("v3")]).toEqual([false, true, false]);
});
