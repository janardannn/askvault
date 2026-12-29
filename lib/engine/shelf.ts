/** Saved embeddings, on the askvault server. They cost money, so they are kept there and only ever made once. */

import { call, ServerProblem } from "../remote";
import { fromPack, toPacks, type Pack, type Vectors } from "./pack";

export interface Shelf {
  /**
   * Everything saved for this model, pack by pack. Throws when that isn't all of it.
   * A pack with embeddings of another length than before replaces all that came before.
   */
  load(model: string): AsyncIterable<Vectors>;
  save(model: string, vectors: Vectors): Promise<void>;
  /** Makes room when much isn't `used` anymore. With nothing in `used`, everything this vault has of the model goes. */
  tidy(model: string, used: ReadonlySet<string>): Promise<void>;
}

/** A server that says nothing for this long won't say more. */
const SILENCE = 60_000;
const CUT_SHORT = "What is saved for search by meaning didn't load completely.";

/** Some of what isn't used is kept, because edits get undone and notes get moved. */
const isWorthTidying = (packs: string[][], used: ReadonlySet<string>) => {
  const all = packs.flat();
  const kept = new Set(all.filter((hash) => used.has(hash))).size;
  return all.length > kept * 2 + 1000 || packs.length > 50 + kept / 250;
};

// said once for each, however often it is loaded
const reported = new Set<string>();
function reportDamage(id: string) {
  if (reported.has(id)) return;
  reported.add(id);
  console.error(`Saved embeddings can't be read and were skipped (pack ${id}).`);
}

/**
 * `vaultId` marks the packs this vault makes, so tidying never touches those of
 * another vault, whose notes nobody has looked at.
 */
export function remoteShelf(base = "", vaultId = ""): Shelf {
  const mine = `${vaultId.replace(/[^A-Za-z0-9]/g, "").slice(0, 8)}.`;
  const address = (model: string, pack?: string) => `${base}/api/vectors?${new URLSearchParams({ model, ...(pack && { pack }) })}`;
  /** This vault's packs by model, with the hashes in them. */
  const known = new Map<string, Map<string, string[]>>();
  const ownPacks = (model: string) => {
    if (!known.has(model)) known.set(model, new Map());
    return known.get(model)!;
  };

  async function* packs(model: string): AsyncGenerator<Pack & { id: string }> {
    for await (const { id, bytes } of stream(address(model))) {
      const pack = fromPack(bytes);
      if (!pack) reportDamage(id);
      else yield { id, ...pack };
    }
  }

  async function save(model: string, vectors: Vectors): Promise<string[]> {
    const ids: string[] = [];
    for (const pack of toPacks(vectors)) {
      const { name, vectors: packed } = fromPack(pack)!;
      const id = mine + name; // so a pack that is sent again because its answer got lost isn't there twice
      await call(address(model, id), { method: "PUT", body: pack });
      ownPacks(model).set(id, packed.map(([hash]) => hash));
      ids.push(id);
    }
    return ids;
  }

  async function remove(model: string, ids: string[]) {
    if (!ids.length) return;
    await call(address(model), { method: "DELETE", json: { packs: ids } });
    for (const id of ids) ownPacks(model).delete(id);
  }

  return {
    async *load(model) {
      let newest = { packedAt: 0, length: 0 };
      for await (const { id, vectors, packedAt } of packs(model)) {
        if (id.startsWith(mine)) ownPacks(model).set(id, vectors.map(([hash]) => hash));
        if (!vectors.length) continue;
        const { length } = vectors[0][1];
        // embeddings of two lengths can't be compared, and a model that changed only makes the new ones
        if (newest.length && length !== newest.length && packedAt < newest.packedAt) continue;
        if (packedAt >= newest.packedAt) newest = { packedAt, length };
        yield vectors;
      }
    },

    save: async (model, vectors) => void (await save(model, vectors)),

    async tidy(model, used) {
      const own = ownPacks(model);
      if (!used.size) return remove(model, [...own.keys()]);
      if (!isWorthTidying([...own.values()], used)) return;
      const kept = new Map<string, Int8Array>();
      const old: string[] = [];
      for await (const { id, vectors } of packs(model)) {
        if (!own.has(id)) continue; // from another vault, or made since by another computer
        old.push(id);
        for (const [hash, v] of vectors) if (used.has(hash)) kept.set(hash, v);
      }
      // the new ones first: if anything goes wrong from here on, there is too much and never too little
      const fresh: string[] = [];
      const all = [...kept].sort(([a], [b]) => (a < b ? -1 : 1));
      for (let i = 0; i < all.length; i += 1000) fresh.push(...(await save(model, all.slice(i, i + 1000))));
      await remove(model, old.filter((id) => !fresh.includes(id)));
    },
  };
}

/** Reads the packs as they come, so the answer is never in memory as a whole. */
async function* stream(address: string): AsyncGenerator<{ id: string; bytes: Uint8Array }> {
  const stop = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stop.abort(new ServerProblem("offline", "The askvault server stopped answering."));
      void reader?.cancel().catch(() => {});
    }, SILENCE);
  };
  heard();
  let chunks: Uint8Array[] = [];
  let size = 0;
  /** The next bytes, or null when the answer ends right here. */
  const take = async (wanted: number): Promise<Uint8Array | null> => {
    while (size < wanted) {
      const { done, value } = await reader!.read().catch((err) => {
        stop.signal.throwIfAborted();
        throw err instanceof ServerProblem ? err : new ServerProblem("offline", CUT_SHORT);
      });
      stop.signal.throwIfAborted();
      heard();
      if (done) {
        if (size) throw new ServerProblem("offline", CUT_SHORT);
        return null;
      }
      chunks.push(value);
      size += value.length;
    }
    const out = new Uint8Array(wanted);
    let at = 0;
    while (at < wanted) {
      const part = chunks[0].subarray(0, wanted - at);
      out.set(part, at);
      at += part.length;
      if (part.length === chunks[0].length) chunks.shift();
      else chunks[0] = chunks[0].subarray(part.length);
    }
    size -= wanted;
    return out;
  };
  const expect = async (wanted: number) => {
    const bytes = wanted ? await take(wanted) : new Uint8Array();
    if (!bytes) throw new ServerProblem("offline", CUT_SHORT);
    return bytes;
  };
  try {
    reader = (await call(address, { signal: stop.signal })).body?.getReader();
    if (!reader) return;
    for (;;) {
      const head = await take(5);
      if (!head) return;
      const id = new TextDecoder().decode(await expect(head[4]));
      yield { id, bytes: await expect(new DataView(head.buffer).getUint32(0)) };
    }
  } finally {
    clearTimeout(timer);
    chunks = [];
    void reader?.cancel().catch(() => {});
  }
}
