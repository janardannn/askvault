/** The part of the askvault server that keeps embeddings, and a shelf in memory for tests that aren't about it. */

import { vi } from "vitest";
import type { Vectors } from "@/lib/engine/pack";
import type { Shelf } from "@/lib/engine/shelf";

/* eslint-disable @typescript-eslint/no-explicit-any */

export function memoryShelf() {
  const kept = new Map<string, Map<string, Int8Array>>();
  const of = (model: string) => kept.get(model) ?? kept.set(model, new Map()).get(model)!;
  const loads: string[] = [];
  const shelf: Shelf = {
    async *load(model) {
      loads.push(model);
      if (of(model).size) yield [...of(model)];
    },
    async save(model, vectors) {
      for (const [hash, v] of vectors) of(model).set(hash, v);
    },
    async tidy(model, used) {
      if (!used.size) kept.delete(model);
    },
  };
  return { shelf, kept, loads };
}

const ok = () => new Response(null, { status: 204 });
export const problem = (status: number, code: string, message: string) => Response.json({ code, message }, { status });

/** Answers /api/vectors. Anything else goes on to the `fetch` that was there. */
export function stubVectors() {
  const packs = new Map<string, Map<string, Uint8Array>>();
  const calls: { method: string; model: string; pack?: string; ids?: string[] }[] = [];
  const server = {
    packs,
    calls,
    /** How many bytes come at a time. */
    chunk: 1000,
    /** Answers instead of the server when it returns something. */
    instead: null as ((method: string) => Response | null | Promise<Response | null>) | null,
    /** The answer to a GET ends after this many bytes, as a broken connection or as if it were complete. */
    cut: null as { after: number; how: "error" | "end" } | null,
    of: (model: string) => packs.get(model) ?? packs.set(model, new Map()).get(model)!,
    count: (method: string) => calls.filter((c) => c.method === method).length,
  };
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: any, init: any = {}) => {
    const at = new URL(String(url), "https://askvault.test");
    if (at.pathname !== "/api/vectors") return rest(url, init);
    init.signal?.throwIfAborted();
    const method = init.method ?? "GET";
    const model = at.searchParams.get("model")!;
    const pack = at.searchParams.get("pack") ?? undefined;
    const ids = method === "DELETE" && init.body ? JSON.parse(init.body).packs : undefined;
    calls.push({ method, model, pack, ids });
    const other = await server.instead?.(method);
    if (other) return other;
    if (method === "PUT") {
      if (!server.of(model).has(pack!)) server.of(model).set(pack!, new Uint8Array(init.body).slice());
      return ok();
    }
    if (method === "DELETE") {
      for (const id of ids ?? [...server.of(model).keys()]) server.of(model).delete(id);
      return ok();
    }
    return new Response(framed([...server.of(model)], server.chunk, server.cut));
  });
  return server;
}

/** Each pack as its length, the length of its id, the id, and the bytes. */
function framed(packs: [string, Uint8Array][], chunk: number, cut: { after: number; how: "error" | "end" } | null) {
  const all: number[] = [];
  const parts: Uint8Array[] = [];
  for (const [id, bytes] of packs) {
    const head = new Uint8Array(5 + id.length);
    new DataView(head.buffer).setUint32(0, bytes.length);
    head[4] = id.length;
    head.set(new TextEncoder().encode(id), 5);
    parts.push(head, bytes);
    all.push(head.length + bytes.length);
  }
  const whole = new Uint8Array(all.reduce((a, b) => a + b, 0));
  let at = 0;
  for (const p of parts) (whole.set(p, at), (at += p.length));
  const end = cut ? Math.min(cut.after, whole.length) : whole.length;
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (sent < end) return c.enqueue(whole.slice(sent, (sent = Math.min(end, sent + chunk))));
      if (cut?.how === "error") c.error(new TypeError("network error"));
      else c.close();
    },
  });
}

/** Embeddings that differ from each other, `length` numbers each. */
export const vectors = (from: number, to: number, length = 8, prefix = "h"): Vectors =>
  Array.from({ length: to - from }, (_, i) => [`${prefix}${from + i}`, Int8Array.from({ length }, (_, j) => ((from + i) * 7 + j * 13) % 127)]);
