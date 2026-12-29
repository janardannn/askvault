/** A vault whose first reading stops shortly before the end, until a test lets it go on. */
import type { Engine } from "@/lib/engine/protocol";
import { OFF } from "./engine-fakes";
import { engineHere } from "./engine-here";
import { FakeFolder } from "./fake-vault";

export const BOAT = "Work/Harbour.md";
const LOG = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`Log/${String(i).padStart(3, "0")}.md`, `Day ${i}. Nothing much happened.`]));

export interface HalfRead {
  engine: Engine;
  folder: FakeFolder;
  /** Lets the reading go on. */
  goOn: () => void;
  /** The reading that has begun. */
  read: Promise<unknown>;
}

/** 200 of 251 notes are in the index. The one about the boat isn't. */
export async function halfRead({ start = true } = {}): Promise<HalfRead> {
  const folder = new FakeFolder({ ...LOG, [BOAT]: "# Launch\nThe zebra boat sails in spring. See [[001]]." });
  let goOn = () => {};
  const free = new Promise<void>((r) => (goOn = r));
  folder.hold = (path) => (path === BOAT ? free : undefined);
  const engine = await engineHere({ kind: "handle", handle: folder.handle });
  if (!start) return { engine, folder, goOn, read: free };
  await engine.configure(OFF);
  const there = new Promise<void>((r) => engine.onStatus((s) => s.done === 200 && r()));
  const read = engine.sync();
  await there;
  return { engine, folder, goOn, read };
}
