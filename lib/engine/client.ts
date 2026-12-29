/** The page's side of the engine: a typed interface over messages to the worker. */

import type { FolderSource } from "../folder";
import { EngineError } from "./errors";
import type { Engine, IndexStatus } from "./protocol";
import type { Method, Opening, Reply, Request } from "./serve";

export interface EnginePort {
  postMessage(message: Request | Opening): void;
  onmessage: ((e: MessageEvent<Reply>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  terminate(): void;
}

/** Longer than the engine gives itself for saving what was paid for. */
const CLOSING_TIME = 6000;

/** An engine for this folder. Its index is empty until the first `sync`. */
export async function createEngine(source: FolderSource, vaultId: string): Promise<Engine> {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const engine = connect(worker);
  worker.postMessage({ open: { source, vaultId } } satisfies Opening);
  try {
    await engine.status();
  } catch (err) {
    worker.terminate();
    throw err;
  }
  return engine;
}

export function connect(port: EnginePort): Engine {
  type Waiting = { resolve: (value: never) => void; reject: (err: Error) => void };
  const waiting = new Map<number, Waiting>();
  const listeners = new Set<(s: IndexStatus) => void>();
  let lastId = 0;
  let ended: string | null = null;
  let last: IndexStatus = { state: "idle", notes: 0, sections: 0, embedded: 0, failed: [], updatedAt: null };

  const end = (why: string) => {
    ended = why;
    for (const w of waiting.values()) w.reject(new EngineError(why));
    waiting.clear();
  };
  port.onmessage = ({ data }) => {
    if ("status" in data) {
      last = data.status;
      return listeners.forEach((cb) => cb(last));
    }
    const w = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error !== undefined) w?.reject(new EngineError(data.error));
    else w?.resolve(data.value as never);
  };
  port.onerror = (e) => {
    const message = `The search engine stopped working${e.message ? ` (${e.message})` : ""}. Reload the page to start it again.`;
    end(message);
    port.terminate();
    listeners.forEach((cb) => cb({ ...last, state: "error", message, problem: "other" }));
  };

  const send = (method: Method, args: unknown[]) =>
    new Promise((resolve, reject) => {
      waiting.set(++lastId, { resolve, reject });
      port.postMessage({ id: lastId, method, args });
    });
  const ask =
    <M extends Method>(method: M) =>
    (...args: Parameters<Engine[M]>) =>
      (ended ? Promise.reject(new EngineError(ended)) : send(method, args)) as ReturnType<Engine[M]>;

  return {
    configure: ask("configure"),
    sync: ask("sync"),
    rebuild: ask("rebuild"),
    status: ask("status"),
    setFolder: ask("setFolder"),
    search: ask("search"),
    relevant: ask("relevant"),
    findExact: ask("findExact"),
    listNotes: ask("listNotes"),
    readNote: ask("readNote"),
    related: ask("related"),
    facets: ask("facets"),
    estimateEmbedding: ask("estimateEmbedding"),
    onStatus(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async close() {
      if (ended) return;
      end("The search engine was closed.");
      // let the worker save what it made, but don't wait forever for one that hangs
      await Promise.race([send("close", []), new Promise((r) => setTimeout(r, CLOSING_TIME))]).catch(() => {});
      port.terminate();
    },
    recall: ask("recall"),
  };
}
