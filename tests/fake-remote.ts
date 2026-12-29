/** A server for items, in memory. Two of anything can share one, like two devices. */
import type { Item, ItemKind, ItemSave } from "@/lib/api";
import { ServerProblem, type Remote } from "@/lib/remote";

export class FakeRemote implements Remote {
  items_ = new Map<string, Item>();
  saves: ItemSave[] = [];
  /** Set to fail every call. */
  offline = false;
  /** Runs before a save is looked at, for being quicker than it. */
  before: ((save: ItemSave) => void | Promise<void>) | null = null;
  private clock = 1_000;

  private check() {
    if (this.offline) throw new ServerProblem("offline", "The askvault server can't be reached.");
  }
  private of = (kinds: ItemKind[]) => [...this.items_.values()].filter((i) => kinds.includes(i.kind));
  async me(): Promise<never> {
    throw new Error("not in this test");
  }
  async versions(kinds: ItemKind[]) {
    this.check();
    return { now: this.clock, versions: this.of(kinds).map(({ data: _, ...v }) => v) };
  }
  async items(kinds: ItemKind[], onList: Parameters<Remote["items"]>[1], onItem: (item: Item) => void) {
    onList(await this.versions(kinds));
    for (const item of this.of(kinds)) if (!item.gone) onItem(structuredClone(item));
  }
  async read(items: { kind: ItemKind; id: string }[]) {
    this.check();
    return items.flatMap(({ kind, id }) => structuredClone(this.items_.get(`${kind}/${id}`)) ?? []);
  }
  async save(save: ItemSave) {
    await this.before?.(save);
    this.check();
    this.saves.push(save);
    const name = `${save.kind}/${save.id}`;
    const now = this.items_.get(name) ?? null;
    if ((now?.version ?? 0) !== save.base) return { clash: { now: structuredClone(now) } };
    const { kind, id, base, data } = save;
    const item: Item = { kind, id, version: base + 1, at: ++this.clock, data: structuredClone(data), ...(data === null && { gone: true as const }) };
    this.items_.set(name, item);
    const { data: _, ...saved } = item;
    return { saved };
  }
  /** Everything there is, as somebody who got hold of the database would see it. */
  get text() {
    return JSON.stringify([...this.items_.values()]);
  }
}
