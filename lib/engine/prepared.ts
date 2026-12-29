/** What was prepared with one embedding model: loaded once, added to, and saved. */

import type { Vectors } from "./pack";
import { Saver } from "./saver";
import type { Db } from "./schema";
import type { Shelf } from "./shelf";
import { VectorTable } from "./vectors";

export class Prepared {
  readonly table: VectorTable;
  readonly saver: Saver;
  isLoaded = false;
  private loading: Promise<void> | null = null;

  constructor(
    db: Db,
    readonly model: string,
    private shelf: Shelf,
    private on: { loaded: () => void; recovered: () => void },
  ) {
    this.table = new VectorTable(db, model);
    this.saver = new Saver((vectors) => shelf.save(model, vectors), on.recovered);
  }

  /** Once, unless that failed. With `again` also for what another tab has saved since. */
  load(again = false): Promise<void> {
    if (again && this.isLoaded) this.loading = null;
    return (this.loading ??= this.read().catch((err) => {
      this.loading = null;
      throw err;
    }));
  }

  private async read() {
    for await (const vectors of this.shelf.load(this.model)) {
      this.table.add(vectors);
      this.on.loaded();
    }
    this.isLoaded = true;
  }

  /** The model is no longer used. What it had goes from the server too, or it would add up there. */
  drop(): void {
    this.saver.stop();
    this.table.forget();
    void this.shelf.tidy(this.model, new Set()).catch(() => {});
  }

  /** New ones, made in this tab. */
  add(vectors: Vectors): void {
    this.table.add(vectors);
    this.saver.add(vectors);
  }
}
