/** Where locked things are kept: single items on the server, by kind. It only ever sees them locked. */

import type { ItemKind } from "./api";
import type { ChunkStore } from "./chunks";
import type { Remote } from "./remote";

/** Someone saved it in the meantime, in another tab or on another device. */
export class ChangedElsewhere extends Error {
  constructor(
    /** What is there now. */
    readonly now: { version: number; data: string | null },
  ) {
    super("This was changed somewhere else in the meantime.");
    this.name = "ChangedElsewhere";
  }
}

const textOf = (data: unknown) => (typeof data === "string" ? data : null);

export class LockedItems implements ChunkStore {
  private versions = new Map<string, number>();
  constructor(
    private remote: Remote,
    private kind: ItemKind,
  ) {}

  async ids(): Promise<string[]> {
    const { versions } = await this.remote.versions([this.kind]);
    for (const v of versions) this.versions.set(v.id, v.version);
    return versions.filter((v) => !v.gone).map((v) => v.id);
  }

  async get(id: string): Promise<string | null> {
    const [item] = await this.remote.read([{ kind: this.kind, id }]);
    this.versions.set(id, item?.version ?? 0);
    return item && !item.gone ? textOf(item.data) : null;
  }

  /** Rejects with ChangedElsewhere when it isn't what was read last any more. */
  async save(id: string, data: string | null): Promise<void> {
    const answer = await this.remote.save({ kind: this.kind, id, base: this.versions.get(id) ?? 0, data, token: crypto.randomUUID() });
    if ("saved" in answer) return void this.versions.set(id, answer.saved.version);
    const { now } = answer.clash;
    this.versions.set(id, now?.version ?? 0);
    throw new ChangedElsewhere({ version: now?.version ?? 0, data: now && !now.gone ? textOf(now.data) : null });
  }

  async remove(id: string): Promise<void> {
    for (;;) {
      try {
        return await this.save(id, null);
      } catch (err) {
        if (!(err instanceof ChangedElsewhere)) throw err;
        if (err.now.data === null) return; // it is gone already
      }
    }
  }
}
