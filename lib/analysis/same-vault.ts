/** Tells whether a report is about the open vault, when the vault's id doesn't say so. */

import type { Engine } from "../engine/protocol";
import { isLeftOut } from "../vault-browser";
import { lookForChanges } from "./folder";
import { hashOf, readWhole } from "./read";
import type { NoteResult, Report } from "./types";

const MOST_COMPARED = 40;

/**
 * At least half of the report's notes are here, and at least half of the ones
 * it has read still say the same. Names alone aren't enough, because two vaults
 * can both have daily notes. Notes that are left out don't count.
 */
export async function hasNotesOf(engine: Engine, report: Report, leftOut: string[]): Promise<boolean> {
  await lookForChanges(engine);
  const wanted = new Map(report.notes.filter((n) => !isLeftOut(n.path, leftOut)).map((n) => [n.path, n]));
  const here: NoteResult[] = [];
  for (let offset = 0, total = 1; offset < total; offset += 100) {
    const page = await engine.listNotes({ sort: "path", limit: 100, offset });
    for (const { path } of page.notes) if (wanted.has(path)) here.push(wanted.get(path)!);
    total = page.total;
  }
  if (here.length < wanted.size / 2) return false;

  const read = here.filter((n) => n.status === "read");
  const step = Math.max(1, read.length / MOST_COMPARED);
  const some = Array.from({ length: Math.min(read.length, MOST_COMPARED) }, (_, i) => read[Math.floor(i * step)]);
  const equal = await Promise.all(some.map(async (n) => (await readWhole(engine, n.path).then(hashOf, () => "")) === n.hash));
  return equal.filter(Boolean).length >= some.length / 2;
}
