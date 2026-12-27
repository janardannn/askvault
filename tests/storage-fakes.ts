/** Stand-ins for storage tests: separate devices, and a Turso endpoint in front of a real SQLite. */
import { DatabaseSync } from "node:sqlite";
import { IDBFactory } from "fake-indexeddb";
import { vi } from "vitest";

export * from "./storage-samples";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** One browser. Call it to make this the browser the code runs in. */
export function device() {
  const idb = new IDBFactory();
  // tabs of one browser hear each other, but never themselves
  const tabs = new Set<any>();
  class Channel {
    onmessage: ((e: { data: unknown }) => void) | null = null;
    constructor() {
      tabs.add(this);
    }
    postMessage(data: unknown) {
      if (!tabs.has(this)) throw Object.assign(new Error("Channel is closed"), { name: "InvalidStateError" });
      for (const tab of tabs) if (tab !== this) setTimeout(() => tabs.has(tab) && tab.onmessage?.({ data }));
    }
    close() {
      tabs.delete(this);
    }
  }
  const saved = new Map<string, string>();
  const storage = {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, String(v)),
    removeItem: (k: string) => void saved.delete(k),
  };
  return () => {
    globalThis.indexedDB = idb;
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("BroadcastChannel", Channel);
  };
}

/** Folder handles can be saved in Chrome, but the fake ones can't be copied. */
export function savableHandles() {
  const real = structuredClone;
  const isHandle = (v: any) => v?.kind === "directory" && "__folder" in v;
  vi.stubGlobal("structuredClone", (v: any) => (isHandle(v) ? v : real(v)));
}

/** The same folder on a Mac or Windows disk, where capitals and accents don't make another name. */
export function macDisk(folder: any): any {
  const same = (name: string) => name.normalize("NFC").toLowerCase();
  const real = async (name: string) => {
    for await (const there of folder.keys()) if (same(there) === same(name)) return there;
    return name;
  };
  return {
    ...folder,
    getFileHandle: async (name: string, opts: any) => folder.getFileHandle(await real(name), opts),
    getDirectoryHandle: async (name: string, opts: any) => macDisk(await folder.getDirectoryHandle(await real(name), opts)),
    removeEntry: async (name: string) => folder.removeEntry(await real(name)),
  };
}

type Value = { type: string; value?: any };
export interface Row { kind: string; id: string; at: number; deleted: number; mark: string | null; data: string | null }

/** Speaks Turso's HTTP protocol and runs the statements it is sent. */
export function fakeTurso(token = "token-for-tests") {
  const sqlite = new DatabaseSync(":memory:");
  const fake = {
    url: "libsql://garden-me.turso.io",
    token,
    bodies: [] as string[],
    /** Answers instead of the database, to act out trouble. */
    instead: null as null | ((url: string, init: any) => Response | Promise<Response>),
    readOnly: false,
    /** Statements that fail, to act out trouble with one of them. */
    refuse: (_args: unknown[]) => false,
    sql: (text: string, ...args: any[]) => sqlite.prepare(text).all(...args) as any[],
    hasTable: () => fake.sql("SELECT name FROM sqlite_master WHERE type = 'table'").length > 0,
    rows: () => (fake.hasTable() ? fake.sql("SELECT * FROM askvault_items ORDER BY kind, id").map((r) => ({ ...r })) : []) as Row[],
  };
  const arg = (v: Value) => (v.type === "null" ? null : v.type === "integer" ? Number(v.value) : v.value);
  const cell = (v: unknown): Value =>
    v === null || v === undefined ? { type: "null" } : typeof v === "number" ? { type: "integer", value: String(v) } : { type: "text", value: v };

  vi.stubGlobal("fetch", async (input: any, init: any = {}) => {
    const url = String(input);
    if (init.body) fake.bodies.push(init.body);
    if (fake.instead) return fake.instead(url, init);
    if (url !== "https://garden-me.turso.io/v2/pipeline") throw new Error(`Unexpected request to ${url}`);
    if (new Headers(init.headers).get("authorization") !== `Bearer ${token}`) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const results = JSON.parse(init.body).requests.map((r: any) => {
      if (r.type === "close") return { type: "ok", response: { type: "close" } };
      try {
        const args = (r.stmt.args ?? []).map(arg);
        if (fake.refuse(args)) throw new Error("SQLite error: string or blob too big");
        if (fake.readOnly && !/^select/i.test(r.stmt.sql)) throw new Error("SQL write operations are forbidden (reads are allowed)");
        const found = sqlite.prepare(r.stmt.sql).all(...args);
        return { type: "ok", response: { type: "execute", result: { cols: [], rows: found.map((row) => Object.values(row).map(cell)), affected_row_count: 0 } } };
      } catch (err) {
        return { type: "error", error: { message: (err as Error).message, code: "SQLITE_UNKNOWN" } };
      }
    });
    return Response.json({ baton: null, base_url: null, results });
  });
  return fake;
}
