import { expect, test } from "vitest";
import { syncRecords, type SyncRecord } from "@/lib/storage/sync";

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
