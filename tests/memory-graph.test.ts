import { expect, test } from "vitest";
import { apply, branchOf, childrenOf, EMPTY, MOST, outline, sound, takeBack, themeOf, type Graph, type Origin, type Step } from "@/lib/memory/graph";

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
  expect(back.learned).toHaveLength(1);
});

test("taking back an old change doesn't undo a later one", () => {
  const second = apply(start(), [{ do: "change", id: "berth", text: "Costs 1500." }], why);
  const third = apply(second, [{ do: "change", id: "berth", text: "Costs 1600." }], why);
  expect(takeBack(third, third.learned[1].id).nodes.berth.text).toBe("Costs 1600.");
  expect(takeBack(third, third.learned[0].id).nodes.berth.text).toBe("Costs 1500.");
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
