/** A small askvault server in memory. It gives the same answers as the real one, and can be slow, lose a reply, be away, or hold something damaged. */
import { ITEM_KINDS, LARGEST_BODY, MOST_READ, PACKED, SAFE_ID, type Item, type ItemKind, type ItemList, type ItemSave, type ItemVersion, type Me, type Problem } from "@/lib/api";
import { Desk, deskIfOpen, setDesk } from "@/lib/desk";
import { ServerProblem, type Remote } from "@/lib/remote";

interface Row extends ItemVersion {
  /** As text, so nothing in the browser can share it. */
  body: string | null;
  token: string;
}

const STATUS: Record<Problem["code"], number> = {
  "signed-out": 401, "someone-else": 403, "other-lock": 403, "no-database": 412, "no-key": 412, database: 503, refused: 400, "too-large": 413, "too-often": 429, "not-set-up": 503, failed: 500,
};
const nameOf = ({ kind, id }: { kind: string; id: string }) => `${kind}/${id}`;

export class FakeServer {
  rows = new Map<string, Row>();
  /** The server's clock, which need not be the browser's. */
  clock: () => number = Date.now;
  /** Milliseconds before every answer. */
  slow = 0;
  /** Nothing gets through in either direction. */
  offline = false;
  /** Every answer is this problem. */
  problem: Problem["code"] | null = null;
  /** This many of the next saves are done, but their answers don't arrive. */
  loseReplies = 0;
  /** Items after which the next list breaks off. */
  breakAfter: number | null = null;
  /** What the server can't open, by "kind/id". */
  damaged = new Set<string>();
  /** What is listed but doesn't come when it is asked for, by "kind/id". */
  withheld = new Set<string>();
  /** Every request, oldest first. */
  requests: { what: "me" | "items" | "versions" | "read" | "save"; about?: string }[] = [];
  saves: ItemSave[] = [];
  me: Me = {
    missing: [], open: true, person: { id: "ada", name: "Ada", email: "ada@example.test", work: false }, database: { kind: "postgresql", host: "db.example.test" },
    key: { last4: "7f3a", connected: true, expiresAt: null }, offers: ["postgresql"], owner: false,
  };

  // ---- for tests ----

  /** Puts something there as another browser would. */
  put(kind: ItemKind, id: string, data: unknown, at = this.clock()): void {
    const version = (this.rows.get(nameOf({ kind, id }))?.version ?? 0) + 1;
    this.rows.set(nameOf({ kind, id }), { kind, id, version, at, body: JSON.stringify(data), token: crypto.randomUUID() });
  }
  delete(kind: ItemKind, id: string): void {
    const version = (this.rows.get(nameOf({ kind, id }))?.version ?? 0) + 1;
    this.rows.set(nameOf({ kind, id }), { kind, id, version, at: this.clock(), gone: true, body: null, token: crypto.randomUUID() });
  }
  /** What is saved, or null. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data(kind: ItemKind, id: string): any {
    const body = this.rows.get(nameOf({ kind, id }))?.body;
    return body ? JSON.parse(body) : null;
  }
  ids(kind: ItemKind): string[] {
    return [...this.rows.values()].filter((r) => r.kind === kind && !r.gone).map((r) => r.id);
  }
  /** Everything there is, as one text to search in. */
  everything(): string {
    return [...this.rows.values()].map((r) => `${nameOf(r)} ${r.body}`).join("\n");
  }
  count(what: FakeServer["requests"][number]["what"]): number {
    return this.requests.filter((r) => r.what === what).length;
  }

  // ---- the server ----

  private async reach(what: FakeServer["requests"][number]["what"], about?: string): Promise<void> {
    this.requests.push({ what, about });
    if (this.slow) await new Promise((r) => setTimeout(r, this.slow));
    if (this.offline) throw new ServerProblem("offline", "The askvault server can't be reached. Check your connection.");
    if (this.problem) throw new ServerProblem(this.problem, `Made up: ${this.problem}.`, STATUS[this.problem]);
  }

  private itemOf({ body, token: _, ...version }: Row): Item {
    return { ...version, data: version.gone || this.damaged.has(nameOf(version)) ? null : JSON.parse(body!) };
  }
  private listOf(kinds: ItemKind[]): ItemList {
    const versions = [...this.rows.values()].filter((r) => kinds.includes(r.kind)).map(({ body: _, token: __, ...version }) => version);
    return { versions, now: this.clock() };
  }
  private write({ kind, id, base, data, token, lock }: ItemSave): { saved: ItemVersion } | { clash: { now: Item | null } } {
    if (lock !== undefined && JSON.parse(this.data("lock", "key") ?? "{}").id !== lock) throw new ServerProblem("other-lock", "Made up: other-lock.", 403);
    if (!ITEM_KINDS.includes(kind) || !SAFE_ID.test(id)) throw new ServerProblem("refused", "Made up: refused.", 400);
    const row = this.rows.get(nameOf({ kind, id }));
    const versionOf = ({ body: _, token: __, ...version }: Row) => version;
    if (row?.token === token) return { saved: versionOf(row) };
    if ((row?.version ?? 0) !== base) return { clash: { now: row ? this.itemOf(row) : null } };
    const next: Row = { kind, id, version: base + 1, at: this.clock(), ...(data === null && { gone: true as const }), body: data === null ? null : JSON.stringify(data), token };
    this.rows.set(nameOf(next), next);
    return { saved: versionOf(next) };
  }

  remote: Remote = {
    me: async () => {
      await this.reach("me");
      return structuredClone(this.me);
    },
    items: async (kinds, onList, onItem) => {
      await this.reach("items", kinds.join());
      const list = this.listOf(kinds);
      onList(structuredClone(list));
      const rows = [...this.rows.values()].filter((r) => kinds.includes(r.kind) && !r.gone).sort((a, b) => b.at - a.at);
      const until = this.breakAfter;
      this.breakAfter = null;
      for (const [i, row] of rows.entries()) {
        if (i === until) throw new ServerProblem("offline", "Your chats didn't load completely.");
        await (this.slow ? new Promise((r) => setTimeout(r, this.slow)) : null);
        onItem(this.itemOf(row));
      }
    },
    versions: async (kinds) => {
      await this.reach("versions", kinds.join());
      return structuredClone(this.listOf(kinds));
    },
    read: async (items) => {
      if (items.length > MOST_READ) throw new ServerProblem("refused", "Made up: too many.", 400);
      await this.reach("read", items.map(nameOf).join());
      return items.flatMap((i) => (this.withheld.has(nameOf(i)) ? [] : (this.rows.get(nameOf(i)) ?? []))).map((r) => this.itemOf(r));
    },
    save: async (save) => {
      const sent = structuredClone(save);
      this.saves.push(sent);
      await this.reach("save", nameOf(save));
      const answer = this.write(sent);
      if (this.loseReplies > 0) {
        this.loseReplies--;
        throw new ServerProblem("offline", "The askvault server can't be reached. Check your connection.");
      }
      return structuredClone(answer);
    },
  };

  /** The same over HTTP, to stand in for `fetch`. */
  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input instanceof Request ? input.url : input), "http://askvault.test");
    try {
      const body = init.body === undefined || init.body === null ? null : JSON.parse(await unpacked(init));
      if (url.pathname === "/api/me") return Response.json(await this.remote.me());
      if (url.pathname === "/api/items/read") return lines(await this.remote.read(body.items));
      if (url.pathname === "/api/items" && init.method === "PUT") {
        const answer = await this.remote.save(body);
        return "saved" in answer ? Response.json(answer.saved) : Response.json(answer.clash, { status: 409 });
      }
      if (url.pathname === "/api/items") {
        const kinds = url.searchParams.get("kinds")!.split(",") as ItemKind[];
        if (url.searchParams.get("only") === "versions") return Response.json(await this.remote.versions(kinds));
        const said: unknown[] = [];
        // it breaks off in the middle of a line, as a connection does
        const whole = await this.remote.items(kinds, (l) => said.push(l), (i) => said.push(i)).then(() => true, (err) => {
          if (!said.length) throw err;
          return false;
        });
        return whole ? lines(said) : new Response(said.map((v) => JSON.stringify(v)).join("\n").slice(0, -5));
      }
      return Response.json({ code: "failed", message: "Made up: no such address." } satisfies Problem, { status: 404 });
    } catch (err) {
      const problem = err as ServerProblem;
      if (problem.code === "offline") throw new TypeError("Failed to fetch");
      return Response.json({ code: problem.code, message: problem.message }, { status: problem.status || 500 });
    }
  };
}

const lines = (values: unknown[]) => new Response(values.map((v) => `${JSON.stringify(v)}\n`).join(""));

async function unpacked({ body, headers }: RequestInit): Promise<string> {
  const packed = new Headers(headers).get(PACKED) === "gzip";
  const bytes = await new Response(body).arrayBuffer();
  if (bytes.byteLength > LARGEST_BODY) throw new ServerProblem("too-large", "Made up: too large.", 413);
  return packed ? new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text() : new TextDecoder().decode(bytes);
}

/** The waits of the desks made here, instead of waiting that long. */
const soon = (ms: number) => new Promise<void>((done) => setTimeout(done, Math.min(ms, 5)));

let inUse: Desk | null = null;
let itsServer: FakeServer;

/** The server behind the desk that is in use, or that was last. */
export const serverInUse = () => itsServer;

/** Opens a desk on this server, as one more browser would, without making it the one in use. */
export async function browserOn(server: FakeServer, wait: (ms: number) => Promise<void> = soon): Promise<Desk> {
  const desk = new Desk(server.remote, { wait, channel: null });
  await desk.open();
  return desk;
}

/** An empty server, and a desk on it that everything in `lib/` uses from now on. */
export async function startDesk(server = new FakeServer(), wait?: (ms: number) => Promise<void>) {
  await stopDesk();
  itsServer = server;
  inUse = await browserOn(server, wait);
  setDesk(inUse);
  return { server, desk: inUse };
}

/** Like closing the tab: what isn't saved by then is lost. */
export async function stopDesk(): Promise<void> {
  setDesk(null);
  await inUse?.close();
  inUse = null;
}

/** Resolves when everything is saved. */
export async function allSaved(desk: Desk | null = deskIfOpen(), ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (desk?.unsaved().count) {
    if (Date.now() > end) throw new Error(`Not saved in time: ${JSON.stringify(desk.unsaved())}`);
    await new Promise((r) => setTimeout(r, 1));
  }
}

/** Another browser saves this, and this one hears of it. */
export async function comesFromElsewhere(kind: ItemKind, id: string, data: unknown): Promise<void> {
  await allSaved(); // the other browser has seen what was done here
  itsServer.put(kind, id, data);
  await deskIfOpen()!.refresh();
}
export async function deletedElsewhere(kind: ItemKind, id: string): Promise<void> {
  await allSaved();
  itsServer.delete(kind, id);
  await deskIfOpen()!.refresh();
}
