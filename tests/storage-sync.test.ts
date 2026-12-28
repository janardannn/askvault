import { expect, test } from "vitest";
import type { StoredChat } from "@/lib/chats";
import { syncRecords, type SyncRecord } from "@/lib/storage/sync";
import { thoroughIn } from "@/lib/thorough";

const rec = (id: string, at: number, data: unknown = { text: `${id}@${at}` }): SyncRecord => ({ kind: "chat", id, at, data });
const gone = (id: string, at: number) => rec(id, at, null);

test("the latest edit wins, in either direction", () => {
  const { toLocal, toMirror } = syncRecords([rec("a", 5), rec("b", 1)], [rec("a", 3), rec("b", 2)]);
  expect(toLocal).toEqual([rec("b", 2)]);
  expect(toMirror).toEqual([rec("a", 5)]);
});

test("what only one side has is copied to the other", () => {
  expect(syncRecords([rec("a", 1)], [rec("b", 1)])).toEqual({ toLocal: [rec("b", 1)], toMirror: [rec("a", 1)] });
});

test("deletions carry over, unless there was a later edit", () => {
  expect(syncRecords([rec("a", 5)], [gone("a", 6)])).toEqual({ toLocal: [gone("a", 6)], toMirror: [] });
  expect(syncRecords([rec("a", 7)], [gone("a", 6)])).toEqual({ toLocal: [], toMirror: [rec("a", 7)] });
  expect(syncRecords([gone("a", 6)], [rec("a", 6)])).toEqual({ toLocal: [], toMirror: [gone("a", 6)] });
});

test("equal records do nothing, whatever order their fields are in", () => {
  expect(syncRecords([rec("a", 1, { x: 1, y: [2], z: undefined })], [rec("a", 1, { y: [2], x: 1 })])).toEqual({ toLocal: [], toMirror: [] });
  expect(syncRecords([gone("a", 1)], [gone("a", 1)])).toEqual({ toLocal: [], toMirror: [] });
});

test("a chat and a report may share an id", () => {
  const report = { ...rec("a", 1), kind: "report" as const };
  expect(syncRecords([rec("a", 9)], [report])).toEqual({ toLocal: [report], toMirror: [rec("a", 9)] });
});

test("one bad record never stops the rest", () => {
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  const bad = [null, { kind: "chat" }, rec("nan", NaN), rec("loop", 1, loop)] as SyncRecord[];
  const { toLocal, toMirror } = syncRecords([...bad, rec("a", 2)], [rec("loop", 1, { other: true }), rec("b", 2)]);
  expect(toLocal).toEqual([rec("b", 2)]);
  expect(toMirror).toEqual([rec("a", 2)]);
});

test("two devices end up the same, whatever order they edit and sync in", () => {
  // a repeatable random number, so a failure can be looked into
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const apply = (side: Map<string, SyncRecord>, records: SyncRecord[]) => records.forEach((r) => side.set(r.id, r));

  for (let round = 0; round < 400; round++) {
    const mirror = new Map<string, SyncRecord>();
    const devices = [new Map<string, SyncRecord>(), new Map<string, SyncRecord>()];
    const sync = (d: number) => {
      const plan = syncRecords([...devices[d].values()], [...mirror.values()]);
      apply(devices[d], plan.toLocal);
      apply(mirror, plan.toMirror);
    };
    for (let step = 0; step < 12; step++) {
      const d = random(2);
      if (random(3) === 0) sync(d);
      else {
        // few ids and few times, so clashes and ties are common
        const id = "abc"[random(3)];
        const at = Math.max(random(6), (devices[d].get(id)?.at ?? -1) + 1);
        devices[d].set(id, random(4) === 0 ? gone(id, at) : rec(id, at, { by: d, step }));
      }
    }
    for (const d of random(2) ? [0, 1, 0] : [1, 0, 1]) sync(d);
    const state = (m: Map<string, SyncRecord>) => [...m.values()].sort((a, b) => a.id.localeCompare(b.id));
    expect(state(devices[0])).toEqual(state(devices[1]));
    expect(state(mirror)).toEqual(state(devices[0]));
    // and another sync changes nothing
    expect(syncRecords(state(devices[0]), state(mirror))).toEqual({ toLocal: [], toMirror: [] });
  }
});

// ---- a reading that was started, and a newer copy that doesn't know of it ------------

const plan = (report?: string, more: object[] = []) => ({
  id: "a", title: "Pricing", updatedAt: 1, editedAt: 1,
  messages: [{ id: "q", role: "user", parts: [{ type: "text", text: "Pricing?" }] }, { id: "p", role: "assistant", parts: [{ type: "data-thorough", data: { scope: { kind: "relevant" }, ...(report && { report }) } }] }, ...more],
});
const reportOf = (r: SyncRecord) => thoroughIn((r.data as StoredChat).messages[1])?.report;

test("a newer version of a chat takes over the report that only the older one has, the same on every device", () => {
  const asked = { id: "q2", role: "user", parts: [{ type: "text", text: "And now?" }] };
  const [started, newer] = [rec("a", 5, plan("r1")), rec("a", 9, plan(undefined, [asked]))];
  const one = syncRecords([started], [newer]);
  const two = syncRecords([newer], [started]);
  expect(one).toEqual(two);
  expect(one.toLocal).toEqual(one.toMirror);
  expect(one.toLocal[0].at).toBe(10); // later than both, so it goes on to the others
  expect(reportOf(one.toLocal[0])).toBe("r1");
  expect((one.toLocal[0].data as StoredChat).messages).toHaveLength(3);
  // and then it's settled
  expect(syncRecords(one.toLocal, one.toMirror)).toEqual({ toLocal: [], toMirror: [] });
});

test("a newer version without the question, a deletion, or another report wins as it is", () => {
  const started = rec("a", 5, plan("r1"));
  const edited = rec("a", 9, { ...plan(), messages: [{ id: "q9", role: "user", parts: [{ type: "text", text: "Hiring?" }] }] });
  expect(syncRecords([started], [edited])).toEqual({ toLocal: [edited], toMirror: [] });
  expect(syncRecords([started], [gone("a", 9)])).toEqual({ toLocal: [gone("a", 9)], toMirror: [] });
  const other = rec("a", 9, plan("r2"));
  expect(syncRecords([started], [other])).toEqual({ toLocal: [other], toMirror: [] });
});
