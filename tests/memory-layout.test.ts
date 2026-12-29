import { expect, test } from "vitest";
import { apply, EMPTY, type Step } from "@/lib/memory/graph";
import { Layout } from "@/lib/memory/layout";

const from = { kind: "self" as const, id: "", title: "", at: 1 };
const graphOf = (themes: number, branches: number, points: number) => {
  const steps: Step[] = [];
  for (let t = 0; t < themes; t++) {
    steps.push({ do: "add", id: `t${t}`, kind: "theme", title: `T${t}` });
    for (let b = 0; b < branches; b++) {
      steps.push({ do: "add", id: `t${t}b${b}`, kind: "branch", title: "B", parent: `t${t}` });
      for (let p = 0; p < points; p++) steps.push({ do: "add", id: `t${t}b${b}p${p}`, kind: "point", title: "P", parent: `t${t}b${b}` });
    }
  }
  return apply(EMPTY, steps, { from });
};
const far = (l: Layout, a: string, b: string) => Math.hypot(l.dots.get(a)!.x - l.dots.get(b)!.x, l.dots.get(a)!.y - l.dots.get(b)!.y);

test("it comes to rest with nobody on top of anybody, and branches near their theme", () => {
  const layout = new Layout();
  layout.set(graphOf(6, 4, 4));
  layout.settle();
  const dots = [...layout.dots.values()];
  expect(dots).toHaveLength(6 * (1 + 4 + 16));
  expect(dots.every((d) => Number.isFinite(d.x) && Number.isFinite(d.y))).toBe(true);
  let closest = Infinity;
  for (const a of dots) for (const b of dots) if (a.id < b.id) closest = Math.min(closest, far(layout, a.id, b.id));
  expect(closest).toBeGreaterThan(8);
  for (let t = 0; t < 6; t++) {
    const others = [0, 1, 2, 3, 4, 5].filter((o) => o !== t);
    expect(far(layout, `t${t}`, `t${t}b0`)).toBeLessThan(Math.min(...others.map((o) => far(layout, `t${o}`, `t${t}b0`))));
  }
  expect(layout.tick()).toBe(false); // and it stays that way
});

test("the same memory looks the same every time, and what was there stays there", () => {
  const [one, two] = [new Layout(), new Layout()];
  for (const l of [one, two]) {
    l.set(graphOf(3, 2, 2));
    l.settle();
  }
  expect([...one.dots.values()]).toEqual([...two.dots.values()]);
  const before = { ...one.dots.get("t0b1")! };
  one.set(graphOf(3, 2, 3));
  expect(one.dots.get("t0b1")).toMatchObject({ x: before.x, y: before.y });
  one.set(graphOf(1, 0, 0));
  expect(one.dots.size).toBe(1);
});

test("a dot can be found, held and moved", () => {
  const layout = new Layout();
  layout.set(graphOf(2, 1, 1));
  layout.hold("t0", 500, 500);
  for (let i = 0; i < 20; i++) layout.tick();
  expect(layout.dots.get("t0")).toMatchObject({ x: 500, y: 500 });
  expect(layout.at(503, 500, 5)!.id).toBe("t0");
  expect(layout.at(5_000, 5_000, 5)).toBeNull();
  layout.release();
  layout.settle();
  expect(layout.dots.get("t0")!.x).toBeLessThan(500);
});

test("a full memory is quick enough to move", () => {
  const layout = new Layout();
  layout.set(graphOf(12, 10, 11));
  for (let i = 0; i < 30; i++) layout.tick();
  const start = performance.now();
  for (let i = 0; i < 20; i++) layout.tick();
  expect((performance.now() - start) / 20).toBeLessThan(40); // about 5 on a free machine
});
