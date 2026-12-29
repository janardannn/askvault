import { expect, test } from "vitest";
import type { Engine, Filters } from "@/lib/engine/protocol";
import { vaultTools } from "@/lib/engine/tools";
import { engineFor } from "./engine-fakes";

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Note { path: string; date: string; tags: string[] }
const FOLDERS = ["Work", "Work/Clients", "Work old", "Journal", "Café"];
const DATES = ["2023-12-31", "2024-01-01", "2024-02-29", "2024-03-01", "2024-03-05", "2024-03-06", "2024-03-28", "2024-03-31", "2024-04-01", "2024-12-31", "2025-01-01", "2029-01-01"];
const TAGS = [[], ["plan"], ["plan/big"], ["urgent"], ["plan", "urgent"]];
const NOTES: Note[] = FOLDERS.flatMap((f, i) => DATES.map((date, j) => ({ path: `${f}/note ${j}.md`, date, tags: TAGS[(i + j) % TAGS.length] })));
const { engine } = await engineFor(
  Object.fromEntries(NOTES.map((n) => [n.path, `---\ndate: ${n.date}\ntags: [${n.tags.join(", ")}]\n---\nlaunch`])),
);

/** What well-formed limits mean, worked out here without the engine. */
function inside(n: Note, f: Filters): boolean {
  const low = (s: string) => s.normalize("NFC").toLowerCase();
  const after = f.after && f.after.padEnd(10, "-01".repeat(2));
  return (
    (!f.folder || low(n.path).startsWith(low(f.folder) + "/")) &&
    (f.tags ?? []).every((t) => n.tags.some((x) => x === low(t) || x.startsWith(low(t) + "/"))) &&
    (!after || n.date >= after.slice(0, 10)) &&
    (!f.before || n.date.slice(0, f.before.length) <= f.before)
  );
}
async function paths(user: Filters, asked: object, name: "search_notes" | "find_exact" | "list_notes"): Promise<string[]> {
  const tool = vaultTools(engine as unknown as Engine, () => user)[name] as any;
  const out = await tool.execute({ query: "launch", text: "launch", limit: name === "list_notes" ? 100 : 20, ...asked }, {});
  return (Array.isArray(out) ? out : (out.hits ?? out.notes)).map((h: any) => h.path);
}
const everyTool = async (user: Filters, asked: object) =>
  (await Promise.all((["search_notes", "find_exact", "list_notes"] as const).map((t) => paths(user, asked, t)))).flat();

test.each(["2024-03", "2024", " 2030-01-01", "2024-03-05T23:59", "2030", "\t2024-12 ", "2024-03-28"])(
  "a user's last day holds when the model asks for notes up to %j",
  async (before) => {
    const found = await everyTool({ before: "2024-03-05" }, { before });
    expect(found.length).toBeGreaterThan(0);
    for (const p of found) expect(NOTES.find((n) => n.path === p)!.date <= "2024-03-05", p).toBe(true);
  },
);

test("a user's first day holds too, and both sides of a limit can come from different people", async () => {
  const dates = async (user: Filters, asked: object) => [...new Set((await paths(user, asked, "list_notes")).map((p) => NOTES.find((n) => n.path === p)!.date))].sort();
  expect(await dates({ after: "2024-03-28" }, { after: "2024", before: "2024-03" })).toEqual(["2024-03-28", "2024-03-31"]);
  expect(await dates({ after: "2024-03", before: "2024-03" }, { after: " 2024-03-06" })).toEqual(["2024-03-06", "2024-03-28", "2024-03-31"]);
  expect(await dates({ after: "2024-04-01" }, { before: "2024-03" })).toEqual([]);
});

test("for random limits, nothing outside the user's own ever comes back", async () => {
  // a repeatable random number, so a failure can be looked into
  let seed = 11;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const pick = <T,>(list: T[]) => list[random(list.length)];
  const maybe = <T,>(list: T[]) => (random(2) ? pick(list) : undefined);
  const sound = (): Filters => ({
    folder: maybe(["Work", "work", "WORK/CLIENTS", "Café", "Cafe\u0301", "Journal"]),
    tags: maybe([[], ["plan"], ["Plan"], ["urgent", "plan"]]),
    after: maybe(["2024", "2024-03", "2024-03-05", "2023-12-31"]),
    before: maybe(["2024", "2024-03", "2024-03-05", "2024-02-29", "2029-01-01"]),
  });
  const odd = () => ({
    folder: maybe(["", " ", "/", ".", "./", "..", "../Journal", "Work/../Journal", " work/ ", "./Work//Clients/", "Wor", "Work old", "Nope", "%", "*"]),
    tags: maybe([[""], ["#"], ["##plan"], [" #PLAN/ "], ["nope"], ["plan", ""], ["pla"]]),
    after: maybe(["", " ", "0", "0000", "2024-03-05 ", "\n2024", "last week", "05/03/2024", "2024-3-5", "2024-13", "-1", "2024-03-05T00:00:00Z"]),
    before: maybe(["", " ", "9", "9999", " 9999-12-31", "2024-99-99", "2024-03-05T23:59:59Z", "'; drop", "2024-00", "31.12.2029", "２０３０"]),
  });
  let checked = 0;
  for (let round = 0; round < 400; round++) {
    const user = sound();
    const strange = random(2) === 1;
    const asked = strange ? odd() : sound();
    const name = pick(["search_notes", "find_exact", "list_notes"] as const);
    const found = await paths(user, asked, name).catch((err: Error) => {
      expect(err.message, JSON.stringify(asked)).toMatch(/YYYY-MM-DD/);
      return null;
    });
    const why = `${name} ${JSON.stringify({ user, asked })}`;
    if (!found) expect(strange, why).toBe(true);
    for (const path of found ?? []) expect(inside(NOTES.find((n) => n.path === path)!, user), `${path} from ${why}`).toBe(true);
    if (strange || !found) continue;
    const both = NOTES.filter((n) => inside(n, user) && inside(n, asked as Filters)).map((n) => n.path);
    if (name === "list_notes") expect(found.sort(), why).toEqual(both.sort());
    checked += both.length;
  }
  expect(checked).toBeGreaterThan(100);
});

test("limits of the user's that can't be read stop the tool instead of being dropped", async () => {
  await expect(everyTool({ before: "soon" }, {})).rejects.toThrow(/YYYY-MM-DD/);
  await expect(everyTool({ before: "soon" }, { before: "2024" })).rejects.toThrow(/YYYY-MM-DD/);
});

test("reading a note stays inside the user's limits while the vault changes", async () => {
  const user: Filters = { folder: "Work" };
  const list = Array.from({ length: 250 }, (_, i) => ({ path: `Work/${String(i).padStart(3, "0")}.md` }));
  let calls = 0;
  const moving = {
    status: async () => ({ state: "idle", updatedAt: 1 }),
    readNote: async (path: string) => ({ path, content: "x" }),
    async listNotes({ offset = 0, limit = 100 }) {
      if (++calls > 50) throw new Error("it never stops asking");
      if (calls === 2) list.unshift({ path: "Work/0 new.md" }); // moves every later page along by one
      return { total: list.length, notes: list.slice(offset, offset + limit) };
    },
  };
  const read = vaultTools(moving as unknown as Engine, () => user).read_note as any;
  expect(await read.execute({ path: "Work/249.md" }, {})).toMatchObject({ path: "Work/249.md" });
  await expect(read.execute({ path: "Journal/note 1.md" }, {})).rejects.toThrow(/limited/);
});
