/** What the browser and the askvault server say to each other. Only shapes and limits, so both sides can use it. */

// ---- the person -------------------------------------------------------------

export const DATABASE_KINDS = ["postgresql", "mysql", "sqlserver", "sqlite"] as const;
/** "mysql" is MariaDB as well, and "sqlite" is Turso. */
export type DatabaseKind = (typeof DATABASE_KINDS)[number];

/** GET /api/me. Secrets never come back, only enough to recognise them. */
export interface Me {
  /** Names of values that are missing in the server's settings. Nobody can sign in until it is empty. */
  missing: string[];
  /** Whether new people can join. */
  open: boolean;
  /** Null when nobody is signed in. */
  person: { /** Goes along with every request, see PERSON. */ id: string; name: string; email: string; /** The account belongs to an employer or school, which can close it. */ work: boolean; /** Milliseconds since signing in with Google, when this was asked. */ signedInFor?: number } | null;
  database: { kind: DatabaseKind; host: string } | null;
  key: { last4: string; /** Made by "Connect OpenRouter". */ connected: boolean; expiresAt: number | null } | null;
  /** Kinds of database this server has been tested with. */
  offers: DatabaseKind[];
  /** The person runs this site and may see how many people use it. */
  owner: boolean;
}

/** GET /api/usage. Only counts, and only for the owner. Everyone else gets a 404. Days are those of UTC. */
export interface Usage {
  /** Everyone who has an account. */
  people: number;
  /** New accounts on each of the last 30 days, the oldest first. */
  joined: { day: string; count: number }[];
  /** People who were here today, in the last 7 days, and in the last 30, each with today. */
  active: { today: number; week: number; month: number };
}

/** Every answer that isn't 2xx, apart from those passed on from OpenRouter. */
export interface Problem {
  /** For code. "signed-out", "no-database" and "no-key" send the person to that step. "someone-else": see PERSON. "other-lock": see ItemSave. */
  code: "signed-out" | "someone-else" | "other-lock" | "no-database" | "no-key" | "database" | "refused" | "too-large" | "too-often" | "not-set-up" | "failed";
  /** A sentence for the person. Never holds an address, a key or a database's own words. */
  message: string;
}

/** POST /api/me/database/check {address} */
export type DatabaseCheck =
  | {
      ok: true;
      kind: DatabaseKind;
      host: string;
      /** "other" holds the data of another account, or of one that was deleted. It can't be opened, only erased. */
      holds: "nothing" | "yours" | "other";
      /** What will be run to add the table. Empty when it is there. */
      statements: string[];
      /** False when the connection is encrypted but nobody vouches for who is on the other side. */
      certified: boolean;
    }
  | { ok: false; message: string };

/** PUT /api/me/database. Answers with Me. */
export interface DatabaseChoice {
  address: string;
  /** Needed when `holds` is "other". */
  erase?: boolean;
  /** Copy everything from the database that is connected now. Answers with NDJSON: MoveStep lines, then {me: Me} or {problem: Problem}. */
  move?: boolean;
}
export interface MoveStep {
  done: number;
  total: number;
}

/** GET /api/me/key. Asks OpenRouter about the key that is saved. */
export interface KeyCheck {
  ok: boolean;
  /** OpenRouter doesn't know the key, or it has ended. */
  rejected: boolean;
  summary: string;
}

// ---- items --------------------------------------------------------------------

/** The server can read "setting" and "vault". Everything else was locked in the browser before. */
export const ITEM_KINDS = ["setting", "vault", "chat", "report", "progress", "picture", "lock", "chunk", "memory"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

/**
 * What belongs to chats. Locked, it is one text. Those from before chats were locked
 * are objects, until a browser with the passphrase comes by them. See lib/locked-remote.ts.
 */
export const CHAT_KINDS = ["chat", "report", "progress", "picture"] as const satisfies ItemKind[];
export const isChatKind = (kind: ItemKind): boolean => (CHAT_KINDS as readonly ItemKind[]).includes(kind);

export const SAFE_ID = /^[A-Za-z0-9_.-]{1,80}$/;

export interface ItemVersion {
  kind: ItemKind;
  id: string;
  /** 1 for the first save, and one more for every other. A deletion counts as a save. */
  version: number;
  /** When it was saved, by the server's clock. */
  at: number;
  /** Deleted. The mark stays, so nothing brings it back by accident. */
  gone?: true;
}
export interface Item extends ItemVersion {
  /** Null when it is gone. */
  data: unknown;
}

/** GET /api/items?kinds=setting,vault. NDJSON: this first, then every item that isn't gone, the last saved first. With &only=versions just this. */
export interface ItemList {
  versions: ItemVersion[];
  /** The server's clock. */
  now: number;
}

/** POST /api/items/read {items}. NDJSON: one Item for each that exists. */
export const MOST_READ = 200;

/** PUT /api/items. Answers with ItemVersion, or with 409 and ItemClash when `base` isn't the latest version. */
export interface ItemSave {
  kind: ItemKind;
  id: string;
  /** The version this builds on. 0 when there is none yet. */
  base: number;
  /** Null deletes it. */
  data: unknown;
  /** Random. The same save sent twice, because its answer was lost, counts once. */
  token: string;
  /** Which lock `data` was locked with, see LockedKey. When the person has started over with another one since, the server says "other-lock": nobody could ever open it. */
  lock?: string;
}
export interface ItemClash {
  /** What is there now. Null when there is nothing. */
  now: Item | null;
}

// ---- embeddings ---------------------------------------------------------------

/**
 * Packs of embeddings by model. What is in a pack is the browser's business.
 * GET /api/vectors?model=…            every pack, each as its length (uint32, big-endian), the length of its id (uint8), the id, and the bytes
 * PUT /api/vectors?model=…&pack=…     the bytes. A pack never changes
 * DELETE /api/vectors?model=…         {packs: string[]}, or every pack of the model without a body
 */
export const LARGEST_PACK = 3_500_000;

// ---- requests -----------------------------------------------------------------

/**
 * A body may be compressed with gzip, which this header tells with "gzip". Vercel takes 4.5 MB at most.
 * "Content-Encoding" isn't used, because servers in between act on it.
 */
export const PACKED = "x-askvault-packed";
export const LARGEST_BODY = 4_400_000;
/** The server passes on one answer for this long, in milliseconds. It belongs to `maxDuration` in the route for OpenRouter, where only a plain number may stand. */
export const LONGEST_STEP = 300_000;

/**
 * Whom the page was opened for, as in Me. Another tab can sign in with another account, and the session is
 * then theirs in every tab. Nothing of one person may be saved, read or paid with the account of the other.
 */
export const PERSON = "x-askvault-person";

/** Where the calls to OpenRouter go. The server adds the key. */
export const OPENROUTER = "/api/openrouter";
/** The only ones it passes on. */
export const PASSED_ON = ["chat/completions", "responses", "embeddings", "rerank"] as const;
/** GET /api/models is OpenRouter's list, and GET /api/models/<id> what it says about who runs one. Both as OpenRouter gives them. */
export const MODELS = "/api/models";

/**
 * How new the page is that asks. A tab stays open while askvault is updated, and one from before chats were
 * locked can't make sense of a locked one. It is told to load the page again.
 */
export const PAGE = "x-askvault-page";
export const PAGE_NOW = 2;
