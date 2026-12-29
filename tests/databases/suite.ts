/** What every kind of database has to do, the same for all of them. */
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, test } from "vitest";
import type { MoveStep } from "@/lib/api";
import { newDataKey } from "@/lib/server/crypto";
import type { Row, Store } from "@/lib/server/store";
import { Refused } from "@/lib/server/trouble";

export interface Bench {
  /** Two databases of the same kind. Each call opens a connection of its own. */
  open(dataKey: Buffer, which?: "first" | "second"): Store;
  /** Straight to the first one, past askvault. */
  run(sql: string): Promise<Record<string, unknown>[]>;
}

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (row: Row | null | undefined) => (row?.body ? new TextDecoder().decode(row.body) : null);
const all = async (rows: AsyncIterable<Row>) => {
  const found: Row[] = [];
  for await (const row of rows) found.push(row);
  return found;
};
const token = () => randomBytes(12).toString("hex");

export function storeSuite(name: string, start: () => Promise<Bench>) {
  describe(name, () => {
    const mine = newDataKey();
    let bench: Bench;
    let store: Store;
    const save = (id: string, base: number, body: string | null, more: { kind?: string; token?: string } = {}) =>
      store.save({ kind: "chat", id, base, body: body === null ? null : bytes(body), token: token(), ...more });

    beforeEach(async () => {
      bench ??= await start();
      for (const which of ["first", "second"] as const) {
        const other = bench.open(mine, which);
        await other.wipe();
        await other.close();
      }
      store = bench.open(mine);
      await store.setUp();
      return () => store.close();
    });

    // ---- saving -------------------------------------------------------------------

    test("the first save is version 1, and the next ones count up", async () => {
      const before = Date.now();
      expect(await save("a", 0, "one")).toMatchObject({ ok: true, version: 1 });
      const second = await save("a", 1, "two");
      expect(second).toMatchObject({ ok: true, version: 2 });
      const [row] = await store.read("chat", ["a"]);
      expect(row).toMatchObject({ kind: "chat", id: "a", version: 2, gone: false });
      expect(text(row)).toBe("two");
      expect(row.at).toBeGreaterThanOrEqual(before);
      expect(row.at).toBe(second.ok && second.at);
    });

    test("a save that builds on an old version gives what is there, and changes nothing", async () => {
      await save("a", 0, "one");
      await save("a", 1, "two");
      for (const base of [0, 1, 3]) {
        const clash = await save("a", base, "late");
        expect(clash).toMatchObject({ ok: false, now: { version: 2, gone: false } });
        expect(text(!clash.ok ? clash.now : null)).toBe("two");
      }
      expect(await save("new", 4, "from nowhere")).toEqual({ ok: false, now: null });
    });

    test("the same save sent again counts once", async () => {
      const first = await save("a", 0, "one", { token: "same" });
      expect(await save("a", 0, "one", { token: "same" })).toEqual(first);
      const next = await save("a", 1, "two", { token: "next" });
      expect(await save("a", 1, "two", { token: "next" })).toEqual(next);
      expect(await store.versions(["chat"])).toMatchObject([{ id: "a", version: 2 }]);
    });

    test("of many saves at once exactly one wins", async () => {
      const first = await Promise.all(Array.from({ length: 6 }, (_, i) => save("a", 0, `first ${i}`)));
      expect(first.filter((s) => s.ok)).toHaveLength(1);
      const second = await Promise.all(Array.from({ length: 6 }, (_, i) => save("a", 1, `second ${i}`)));
      expect(second.filter((s) => s.ok)).toHaveLength(1);
      const winner = second.findIndex((s) => s.ok);
      expect(text((await store.read("chat", ["a"]))[0])).toBe(`second ${winner}`);
    });

    test("a deleted item leaves a mark, and only a save that knows of it brings it back", async () => {
      await save("a", 0, "one");
      expect(await save("a", 1, null)).toMatchObject({ ok: true, version: 2 });
      expect(await store.versions(["chat"])).toMatchObject([{ id: "a", version: 2, gone: true }]);
      expect(await save("a", 1, "from another tab")).toMatchObject({ ok: false, now: { version: 2, gone: true, body: null } });
      expect(await save("a", 0, "from another tab")).toMatchObject({ ok: false, now: { gone: true } });
      expect(await save("a", 2, "again")).toMatchObject({ ok: true, version: 3 });
      expect(text((await store.read("chat", ["a"]))[0])).toBe("again");
    });

    test("ids that differ only in capitals are different items", async () => {
      await save("Abc", 0, "one");
      expect(await save("abc", 0, "two")).toMatchObject({ ok: true, version: 1 });
      expect(await store.read("chat", ["Abc"])).toHaveLength(1);
      expect(text((await store.read("chat", ["Abc"]))[0])).toBe("one");
      await store.drop("chat", ["ABC"]);
      expect(await store.versions(["chat"])).toHaveLength(2);
    });

    test("what is in an id or a kind is never taken for SQL", async () => {
      const odd = `x'); DROP TABLE askvault_store; --"\``;
      await store.save({ kind: odd, id: odd, base: 0, body: bytes("odd"), token: "" });
      expect(text((await store.read(odd, [odd]))[0])).toBe("odd");
      expect(await store.versions([odd])).toHaveLength(1);
      await store.drop(odd, [odd]);
      expect(await store.versions([odd, "chat"])).toEqual([]);
    });

    // ---- reading ------------------------------------------------------------------

    test("5 MB that can't be made smaller come back the same", async () => {
      const large = randomBytes(5_000_000);
      expect(await store.save({ kind: "picture", id: "large", base: 0, body: large, token: token() })).toMatchObject({ ok: true });
      await store.add("vectors", "pack", large);
      for (const kind of ["picture", "vectors"]) expect(Buffer.compare((await store.read(kind, [kind === "picture" ? "large" : "pack"]))[0].body!, large)).toBe(0);
    });

    test("what comes in is counted for each question, so a connection can be used for long", async () => {
      const [large, before] = [randomBytes(4_000_000), Date.now()];
      expect(await store.save({ kind: "chat", id: "large", base: 0, body: large, token: token() })).toMatchObject({ ok: true });
      // one at a time, so that they share a connection: 40 MB, and in Postgres twice that
      for (let i = 0; i < 10; i++) expect((await store.read("chat", ["large"]))[0].body).toHaveLength(large.length);
      expect(Date.now() - before).toBeLessThan(30_000);
    });

    test("more than fits in one page comes whole, the last saved first", async () => {
      for (let i = 0; i < 230; i += 10) await Promise.all(Array.from({ length: 10 }, (_, n) => save(`c${i + n}`, 0, `chat ${i + n}`)));
      for (const id of ["l1", "l2", "l3"]) await store.add("vectors", id, randomBytes(4_000_000));
      await save("setting-1", 0, "s", { kind: "setting" });
      const rows = await all(store.each(["chat", "setting"]));
      expect(rows).toHaveLength(231);
      expect(rows.map((r) => r.at)).toEqual(rows.map((r) => r.at).sort((a, b) => b - a));
      expect(rows.filter((r) => r.kind === "chat").every((r) => text(r) === `chat ${r.id.slice(1)}`)).toBe(true);
      expect((await all(store.each(["vectors"]))).map((r) => r.body?.length)).toEqual([4_000_000, 4_000_000, 4_000_000]);
      expect(await all(store.each([]))).toEqual([]);
      expect(await store.versions([])).toEqual([]);
      expect(await store.read("chat", [])).toEqual([]);
      expect((await store.read("chat", ["c1", "nothing", "c2"])).map((r) => r.id).sort()).toEqual(["c1", "c2"]);
    });

    test("versions come without contents, and never name the mark of the owner", async () => {
      await save("a", 0, "one");
      const [version, ...more] = await store.versions(["chat", "meta"]);
      expect(Object.keys(version).sort()).toEqual(["at", "gone", "id", "kind", "version"]);
      expect(more.map((m) => m.kind)).toEqual(["meta"]);
    });

    // ---- embeddings ---------------------------------------------------------------

    test("a pack is written once, and goes when it is dropped", async () => {
      await store.add("vectors", "p1", bytes("first"));
      await store.add("vectors", "p1", bytes("second"));
      await store.add("vectors", "p2", bytes("third"));
      await store.add("other-model", "p1", bytes("fourth"));
      expect(text((await store.read("vectors", ["p1"]))[0])).toBe("first");
      await store.drop("vectors", []);
      expect(await store.versions(["vectors"])).toHaveLength(2);
      await store.drop("vectors", ["p1", "nothing"]);
      expect((await store.versions(["vectors"])).map((v) => v.id)).toEqual(["p2"]);
      await store.drop("vectors");
      expect(await store.versions(["vectors"])).toEqual([]);
      expect(await store.versions(["other-model"])).toHaveLength(1);
    });

    // ---- whose it is, and what can be seen -----------------------------------------

    test("holds tells nothing, yours and other", async () => {
      await save("a", 0, "one");
      expect(await store.holds()).toBe("yours");
      const stranger = bench.open(newDataKey());
      expect(await stranger.holds()).toBe("other");
      await expect(stranger.setUp()).rejects.toThrow(Refused);
      expect(text((await store.read("chat", ["a"]))[0])).toBe("one");
      expect((await stranger.read("chat", ["a"]))[0].body).toBeNull();

      await stranger.setUp({ erase: true });
      expect(await stranger.holds()).toBe("yours");
      expect(await stranger.versions(["chat"])).toEqual([]);
      expect(await store.holds()).toBe("other");

      await stranger.wipe();
      expect(await stranger.holds()).toBe("nothing");
      expect(await stranger.ready()).toBe(false);
      await stranger.wipe(); // nothing to do
      await stranger.close();
    });

    test("one's own data is never erased by setting up again", async () => {
      await save("a", 0, "one");
      await store.setUp({ erase: true });
      expect(await store.versions(["chat"])).toHaveLength(1);
    });

    test("a table with rows but without the mark, or with other columns, belongs to somebody else", async () => {
      await save("a", 0, "one");
      await store.drop("meta");
      expect(await store.holds()).toBe("other");
      await store.wipe();
      await bench.run("CREATE TABLE askvault_store (something INTEGER)");
      expect(await store.holds()).toBe("other");
      expect(await store.ready()).toBe(true);
      await store.setUp({ erase: true });
      expect(await store.holds()).toBe("yours");
    });

    test("two people who set up at once don't end up in one table", async () => {
      await store.wipe();
      const stores = Array.from({ length: 4 }, () => bench.open(newDataKey()));
      const results = await Promise.allSettled(stores.map((s) => s.setUp()));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      await Promise.all(stores.map((s) => s.close()));
    });

    test("bodies that were swapped or changed can't be opened, and are told apart from deleted ones", async () => {
      await save("a", 0, "one");
      await save("b", 0, "two");
      const swap = async (to: string, from: string) => bench.run(`UPDATE askvault_store SET body = (SELECT body FROM (SELECT body FROM askvault_store WHERE id = '${from}') AS x) WHERE id = '${to}'`);
      await swap("a", "b");
      const rows = await store.read("chat", ["a", "b"]);
      expect(rows.find((r) => r.id === "a")).toMatchObject({ body: null, gone: false });
      expect(text(rows.find((r) => r.id === "b"))).toBe("two");
    });

    test("nothing that was saved can be read in the database", async () => {
      await save("a", 0, "a chat about the tidewheel ".repeat(50));
      await store.add("vectors", "p", bytes("tidewheel tidewheel"));
      const rows = await bench.run("SELECT * FROM askvault_store");
      expect(rows).toHaveLength(3);
      const seen = rows.map((row) => Object.values(row).map((v) => (v instanceof Uint8Array || v instanceof ArrayBuffer ? Buffer.from(v as ArrayBuffer).toString("latin1") : String(v))).join(" ")).join("\n");
      expect(seen).toContain("vectors");
      expect(seen).not.toMatch(/tidewheel/i);
    });

    // ---- moving ---------------------------------------------------------------------

    test("a copy has the same rows, and a second one changes nothing", async () => {
      for (let i = 0; i < 120; i++) await save(`c${i}`, 0, `chat ${i}`);
      await save("c1", 1, "changed");
      await save("c2", 1, null);
      await store.add("vectors", "p", randomBytes(3_000_000));
      await store.add("vectors", "q", randomBytes(3_000_000));
      const other = bench.open(mine, "second");
      await other.setUp();
      const steps: MoveStep[] = [];
      await store.copyTo(other, (step) => steps.push(step));
      expect(steps[0]).toEqual({ done: 0, total: 122 });
      expect(steps.at(-1)).toEqual({ done: 122, total: 122 });
      const rows = async (s: Store) => (await all(s.each(["chat", "vectors"]))).map((r) => ({ ...r, body: r.body && Buffer.from(r.body).toString("base64") }));
      const [here, there] = [await rows(store), await rows(other)];
      expect(there).toEqual(here);
      expect(here.find((r) => r.id === "c2")).toMatchObject({ gone: true, version: 2 });

      const again: MoveStep[] = [];
      await store.copyTo(other, (step) => again.push(step));
      expect(again).toEqual([{ done: 122, total: 122 }]);
      expect(await rows(other)).toEqual(there);
      await other.close();
    });

    test("where both have an item, the one saved last wins, and an old tab notices", async () => {
      const other = bench.open(mine, "second");
      await other.setUp();
      const put = (s: Store, id: string, base: number, body: string) => s.save({ kind: "chat", id, base, body: bytes(body), token: token() });
      await put(other, "a", 0, "there, old");
      await put(other, "a", 1, "there, old, second");
      await put(store, "b", 0, "here, old");
      await new Promise((resolve) => setTimeout(resolve, 5));
      await put(store, "a", 0, "here, new");
      await put(other, "b", 0, "there, new");
      await store.copyTo(other, () => {});
      const rows = await other.read("chat", ["a", "b"]);
      expect(Object.fromEntries(rows.map((r) => [r.id, text(r)]))).toEqual({ a: "here, new", b: "there, new" });
      expect(await put(other, "a", 2, "from a tab that saw version 2")).toMatchObject({ ok: false });
      await other.close();
    });

    test("what is saved while it is being copied arrives as well", async () => {
      for (let i = 0; i < 30; i++) await save(`c${i}`, 0, `chat ${i}`);
      const other = bench.open(mine, "second");
      await other.setUp();
      let late: Promise<unknown> | null = null;
      await store.copyTo(other, () => void (late ??= save("late", 0, "late")));
      await late;
      await store.copyTo(other, () => {});
      expect(text((await other.read("chat", ["late"]))[0])).toBe("late");
      await other.close();
    });
  });
}
