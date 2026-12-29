import { expect, test } from "vitest";
import { apply, branchOf, childrenOf, EMPTY, MOST, outline, sound, takeBack, themeOf, whyStays, type Graph, type Origin, type Step } from "@/lib/memory/graph";

const chat: Origin = { kind: "chat", id: "c1", title: "Berths", at: 1 };
const why = { from: chat, now: 1_000 };
const base: Step[] = [
  { do: "add", id: "sea", kind: "theme", title: "Sailing" },
  { do: "add", id: "work", kind: "theme", title: "Work" },
  { do: "add", id: "boat", kind: "branch", title: "The boat", parent: "sea" },
  { do: "add", id: "berth", kind: "point", title: "Berth in Oslo", text: "Costs 1400.", parent: "boat", links: ["work"], sure: "said" },
];
const start = () => apply(EMPTY, base, why);
const ids = (g: Graph) => Object.keys(g.nodes).sort();

test("themes, branches and points hang together, and links are known at both ends", () => {
  const g = start();
  expect(childrenOf(g, null).map((n) => n.title)).toEqual(["Sailing", "Work"]);
  expect(themeOf(g, "berth")!.id).toBe("sea");
  expect(g.nodes.berth).toMatchObject({ links: ["work"], sure: "said", from: [chat], at: 1_000 });
  expect(g.nodes.work.links).toEqual(["berth"]);
  expect(branchOf(g, "sea")).toEqual(["sea", "boat", "berth"]);
});

test("steps that make no sense are left out, and the rest is done", () => {
  const g = apply(start(), [
    { do: "add", id: "x1", kind: "branch", title: "Lost", parent: "nowhere" },
    { do: "add", id: "x2", kind: "point", title: "Below a point", parent: "berth" },
    { do: "add", id: "x3", kind: "theme", title: "A theme inside", parent: "sea" },
    { do: "add", id: "x4", kind: "theme", title: "   " },
    { do: "add", id: "sea", kind: "theme", title: "Taken" },
    { do: "move", id: "boat", parent: "boat" },
    { do: "move", id: "sea", parent: "work" },
    { do: "change", id: "nowhere", title: "?" },
    { do: "link", id: "berth", to: "boat" }, // already hangs from it
    { do: "change", id: "berth", text: "Costs 1500." },
  ], why);
  expect(ids(g)).toEqual(ids(start()));
  expect(g.nodes.sea.title).toBe("Sailing");
  expect(g.nodes.berth.text).toBe("Costs 1500.");
  expect(g.nodes.berth.links).toEqual(["work"]);
});

test("a branch can't be moved below itself", () => {
  const g = apply(start(), [{ do: "add", id: "sails", kind: "branch", title: "Sails", parent: "boat" }, { do: "move", id: "boat", parent: "sails" }], why);
  expect(g.nodes.boat.parent).toBe("sea");
});

test("deleting takes what is below along, and no link leads nowhere", () => {
  const g = apply(start(), [{ do: "delete", id: "sea" }], why);
  expect(ids(g)).toEqual(["work"]);
  expect(g.nodes.work.links).toEqual([]);
});

test("a change can be taken back whole", () => {
  const before = start();
  const after = apply(before, [{ do: "delete", id: "sea" }, { do: "change", id: "work", title: "The office" }], why);
  expect(after.learned[0].did.map((d) => d.what).sort()).toEqual(["changed", "deleted", "deleted", "deleted"]);
  const back = takeBack(after, after.learned[0].id);
  expect(back.nodes).toEqual(before.nodes);
  expect(back.learned).toEqual(before.learned);
});

test("taking back an old change keeps what was built on it whole", () => {
  const first = start();
  const second = apply(first, [{ do: "add", id: "oslo", kind: "point", title: "Oslo", parent: "boat", links: ["berth"] }], { ...why, now: 2_000 });
  const back = takeBack(second, first.learned[0].id);
  expect(ids(back)).toEqual(["berth", "boat", "oslo", "sea"]);
  expect(back.nodes.berth.links).toEqual(["oslo"]);
  // what stays can still be taken back once nothing hangs from it
  expect(back.learned[1].did.map((d) => d.title)).toEqual(["Sailing", "The boat", "Berth in Oslo"]);
  expect(ids(takeBack(takeBack(back, back.learned[0].id), first.learned[0].id))).toEqual([]);
});

test("taking back an old change doesn't undo a later one", () => {
  const second = apply(start(), [{ do: "change", id: "berth", text: "Costs 1500." }], why);
  const third = apply(second, [{ do: "change", id: "berth", text: "Costs 1600." }], why);
  expect(takeBack(third, third.learned[1].id).nodes.berth.text).toBe("Costs 1600.");
  expect(takeBack(third, third.learned[0].id).nodes.berth.text).toBe("Costs 1500.");
});

/** Each of these is one change, and its number is its name. */
const after = (first: Graph, ...changes: Step[][]) => changes.reduce((g, steps, i) => apply(g, steps, { from: chat, now: 2_000 + i, id: `${i + 2}` }), first);

test("a deleted entry whose branch was deleted later waits for it, and both can come back", () => {
  const first = start();
  const g = after(first, [{ do: "delete", id: "berth" }], [{ do: "delete", id: "boat" }]);
  expect(takeBack(g, "2")).toBe(g); // nothing was done, so its record is still there
  expect(whyStays(g, "2")).toBe("“Berth in Oslo” was below “The boat”, which was deleted later. Undo that first.");
  expect(whyStays(g, "3")).toBeNull();
  const back = takeBack(takeBack(g, "3"), "2");
  expect(back).toEqual(first);
});

test("taking back a move never makes a loop, or leaves an entry without a place", () => {
  const more = after(start(), [{ do: "add", id: "port", kind: "branch", title: "The harbour", parent: "boat" }, { do: "add", id: "fee", kind: "point", title: "Harbour fee", parent: "port" }], [{ do: "move", id: "port", parent: "sea" }]);
  const turned = apply(more, [{ do: "move", id: "boat", parent: "port" }], { ...why, id: "4" });
  expect(takeBack(turned, "3")).toBe(turned);
  expect(whyStays(turned, "3")).toBe("“The harbour” was below “The boat”, which is below it now. Undo that first.");
  expect(takeBack(takeBack(turned, "4"), "3").nodes.port.parent).toBe("boat");

  const without = apply(more, [{ do: "delete", id: "boat" }], { ...why, id: "4" });
  expect(takeBack(without, "3")).toBe(without);
  expect(whyStays(without, "3")).toContain("which was deleted later");
});

test("a change that was changed again since stays in the list, and says so", () => {
  const g = after(start(), [{ do: "change", id: "berth", text: "Costs 1500." }], [{ do: "change", id: "berth", text: "Costs 1600." }], [{ do: "delete", id: "berth" }]);
  expect(takeBack(g, "2")).toBe(g);
  expect(whyStays(g, "2")).toBe("“Berth in Oslo” was deleted later. Undo that first.");
  const there = takeBack(g, "4");
  expect(takeBack(there, "2")).toBe(there);
  expect(whyStays(there, "2")).toBe("“Berth in Oslo” was changed again later. Undo that first.");
  expect(takeBack(takeBack(there, "3"), "2").nodes.berth.text).toBe("Costs 1400.");
});

test("an entry whose branch was itself taken back says that there is no place for it", () => {
  const g = after(start(), [{ do: "add", id: "port", kind: "branch", title: "The harbour", parent: "sea" }], [{ do: "add", id: "fee", kind: "point", title: "Harbour fee", parent: "port" }], [{ do: "delete", id: "fee" }]);
  const without = takeBack(g, "2");
  expect(without.nodes.port).toBeUndefined();
  expect(takeBack(without, "4")).toBe(without);
  expect(whyStays(without, "4")).toBe("“Harbour fee” can’t go back, because the entry it was below is gone.");
});

test("what can be put back is, and the rest of the change stays to be tried again", () => {
  const g = after(start(), [{ do: "delete", id: "berth" }, { do: "change", id: "work", title: "The office" }], [{ do: "delete", id: "boat" }]);
  const some = takeBack(g, "2");
  expect(some.nodes.work.title).toBe("Work");
  expect(some.learned.find((l) => l.id === "2")!.did.map((d) => d.title)).toEqual(["Berth in Oslo"]);
  expect(whyStays(g, "2")).toContain("“Berth in Oslo” was below “The boat”");
  const all = takeBack(takeBack(some, "3"), "2");
  expect(all.nodes).toEqual(start().nodes);
});

test("bringing back a deleted entry leaves what it is linked with as that is now", () => {
  const g = after(start(), [{ do: "change", id: "work", text: "Four days a week." }], [{ do: "delete", id: "berth" }]);
  const back = takeBack(takeBack(g, "2"), "3"); // the older one first
  expect(back.nodes.work).toMatchObject({ text: "", links: ["berth"] });
  expect(back.nodes).toEqual(start().nodes);
});

test("in whatever order changes are taken back, nothing else goes, and what can't be done changes nothing", () => {
  let seed = 7;
  const pick = <T,>(list: T[]): T => list[(seed = (seed * 16807) % 2147483647) % list.length];
  for (let round = 0; round < 300; round++) {
    let g = start();
    for (let i = 2; i < 12; i++) {
      const id = () => pick([...Object.keys(g.nodes), "sea"]);
      const kind = pick<"branch" | "point">(["branch", "branch", "point"]);
      const step = (): Step =>
        pick<() => Step>([
          () => ({ do: "add", id: `n${i}${pick(["a", "b", "c"])}`, kind, title: `Entry ${i}`, parent: id(), links: [id()] }), () => ({ do: "move", id: id(), parent: id() }), () => ({ do: "move", id: id(), parent: id() }),
          () => ({ do: "change", id: id(), text: `Text ${i}` }), () => ({ do: "delete", id: id() }), () => ({ do: "link", id: id(), to: id() }),
        ])();
      g = apply(g, [step(), step()], { from: chat, now: i, id: `${i}` });
    }
    // the latest first leads back to the beginning, as far as the changes are known
    const newest = g.learned.reduce((now, l) => takeBack(now, l.id), g);
    expect(newest).toMatchObject({ nodes: {}, learned: [] });

    for (let tries = 0; tries < 60 && g.learned.length; tries++) {
      const change = pick(g.learned);
      const next = takeBack(g, change.id);
      const added = change.did.filter((d) => d.what === "added").map((d) => d.id);
      expect(Object.keys(g.nodes).filter((id) => !next.nodes[id] && !added.includes(id))).toEqual([]);
      expect(sound(next)).toEqual(next); // no loop, and nothing without a place
      expect(whyStays(g, change.id) === null).toBe(!next.learned.some((l) => l.id === change.id));
      if (JSON.stringify(next.nodes) === JSON.stringify(g.nodes)) expect(next).toBe(g);
      g = next;
    }
  }
});

test("nothing is written down for a step that changed nothing", () => {
  const g = start();
  expect(apply(g, [{ do: "change", id: "sea", title: "Sailing" }, { do: "delete", id: "nowhere" }], why).learned).toHaveLength(1);
  expect(apply(g, [{ do: "pin", id: "sea" }], null).learned).toHaveLength(1);
  expect(apply(g, [{ do: "pin", id: "sea" }], null).nodes.sea.pinned).toBe(true);
  expect(apply(apply(g, [{ do: "pin", id: "sea" }], null), [{ do: "unpin", id: "sea" }], null).nodes.sea).not.toHaveProperty("pinned");
});

test("the same steps on top of someone else's change keep both", () => {
  const theirs = apply(start(), [{ do: "change", id: "sea", text: "Every summer." }], why);
  const both = apply(theirs, [{ do: "change", id: "sea", title: "Sea and sails" }], why);
  expect(both.nodes.sea).toMatchObject({ title: "Sea and sails", text: "Every summer." });
});

test("it stays within its limits", () => {
  const many = Array.from({ length: MOST.nodes + 50 }, (_, i): Step => ({ do: "add", id: `t${i}`, kind: "theme", title: `Theme ${i} ${"long ".repeat(40)}` }));
  const g = apply(EMPTY, many, why);
  expect(ids(g)).toHaveLength(MOST.nodes);
  expect(g.nodes.t0.title.length).toBeLessThanOrEqual(MOST.title);
  let deep: Graph = apply(EMPTY, [{ do: "add", id: "d0", kind: "theme", title: "0" }], why);
  for (let i = 1; i < 9; i++) deep = apply(deep, [{ do: "add", id: `d${i}`, kind: "branch", title: `${i}`, parent: `d${i - 1}` }], why);
  expect(ids(deep)).toHaveLength(MOST.depth);
});

test("what was saved damaged can still be shown", () => {
  const g = start();
  const n = g.nodes;
  const broken = {
    ...g,
    nodes: {
      ...n,
      boat: { ...n.boat, parent: "berth" }, // a loop
      berth: { ...n.berth, links: ["work", "gone", "berth"] },
      odd: { id: "odd", kind: "planet" },
      alone: { ...n.boat, id: "alone", parent: "gone" },
    },
    seen: { c1: "m1", c2: 5 },
    spent: "much",
  };
  const fine = sound(JSON.parse(JSON.stringify(broken)));
  expect(ids(fine)).toEqual(["sea", "work"]);
  expect(fine.nodes.work.links).toEqual([]);
  expect(fine).toMatchObject({ seen: { c1: "m1" }, spent: 0 });
  expect(sound(null)).toEqual(EMPTY);
  expect(sound(g)).toEqual(g);
});

test("the outline names each node by a number", () => {
  const { text, ids: order } = outline(start());
  expect(text.split("\n")).toContain("    #3 point: Berth in Oslo | Costs 1400.");
  expect(order[2]).toBe("berth");
});
