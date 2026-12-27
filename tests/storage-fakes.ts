/** Stand-ins for storage tests: separate devices, and a Turso endpoint in front of a real SQLite. */
import { DatabaseSync } from "node:sqlite";
import { IDBFactory } from "fake-indexeddb";
import { vi } from "vitest";
import type { StoredChat } from "@/lib/chats";
import type { Report } from "@/lib/analysis/types";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** One browser. Call it to make this the browser the code runs in. */
export function device() {
  const idb = new IDBFactory();
  const saved = new Map<string, string>();
  const storage = {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, String(v)),
    removeItem: (k: string) => void saved.delete(k),
  };
  return () => {
    globalThis.indexedDB = idb;
    vi.stubGlobal("localStorage", storage);
  };
}

let ids = 0;
export const uuid = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;

export const chat = (over: Partial<StoredChat> = {}): StoredChat => ({
  id: uuid(), title: "Kitchen plans", model: "a/b", vaultLabel: "Garden", createdAt: 100, updatedAt: 100,
  messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "Where is the kettle?" }] }] as any, ...over,
});
export const report = (over: Partial<Report> = {}): Report => ({
  id: uuid(), title: "Pricing over time", question: "How did pricing change?", scope: { kind: "filters", filters: { folder: "Work" } },
  model: "a/b", vaultId: "v", vaultLabel: "Garden", state: "done",
  notes: [{ path: "Work/pricing.md", hash: "h", status: "read", findings: [{ path: "Work/pricing.md", claim: "It went up", quote: "we raised it to twelve", line: 4 }] }],
  droppedQuotes: 0, markdown: "It went up (Work/pricing.md:4).", estimatedCost: 0, cost: 0, createdAt: 100, updatedAt: 100, ...over,
});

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
