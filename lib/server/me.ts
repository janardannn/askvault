/** The person's own page: who they are, their database and their key, without the secrets. */

import type { DatabaseCheck, DatabaseChoice, DatabaseKind, Me } from "@/lib/api";
import type { Keeper } from "./accounts";
import { readAddress } from "./address";
import { SHORT, sessionCookie } from "./auth";
import { DatabaseTrouble } from "./database-trouble";
import { readEnv, type ServerEnv } from "./env";
import { json, lines, problemOf, note, type Asking, type Server } from "./request";
import { statementsFor, type Store } from "./store";
import { Refused, Trouble } from "./trouble";

/** SQL Server and Turso join them once the tests of `npm run test:databases` have passed on a real one. */
export const OFFERS: DatabaseKind[] = ["postgresql", "mysql"];
const NOT_YET: Partial<Record<DatabaseKind, string>> = { sqlserver: "SQL Server", sqlite: "Turso" };

/** Before the address is looked at more closely: what is wrong with it doesn't matter then. */
function checkOffered(kind: DatabaseKind) {
  if (!OFFERS.includes(kind)) throw new Refused(`askvault hasn't been tested with ${NOT_YET[kind]} yet. Use Postgres, MySQL or MariaDB.`);
}

/** Only counts for someone whose address Google vouches for. */
export const isOwner = ({ person }: Asking, { owner }: ServerEnv) => !!owner && person.verified === true && person.email.toLowerCase() === owner;

export function meOf(asking: Asking | null, env: ServerEnv | null, missing: string[] = []): Me {
  const { key, database } = asking?.keeper ?? { key: null, database: null };
  return {
    missing,
    open: env?.signUps ?? false,
    person: asking && { id: asking.userId, name: asking.name, email: asking.email, work: !!asking.person.hd, ...(asking.person.since && { signedInFor: Math.max(0, Date.now() - asking.person.since) }) },
    database: database && { kind: database.kind, host: database.host },
    key: key && { last4: key.value.slice(-4), connected: key.connected, expiresAt: key.expiresAt },
    offers: OFFERS,
    owner: !!asking && !!env && isOwner(asking, env),
  };
}

/** What is missing in the settings, for the first visit of whoever sets the site up. */
export const notSetUp = () => meOf(null, null, readEnv().missing);

/** As it is after a change. */
export async function meNow(asking: Asking, { accounts, env }: Server): Promise<Me> {
  return meOf({ ...asking, keeper: await accounts.keeper(asking.userId) }, env);
}

export function signedOut(env: ServerEnv): Response {
  const response = json(meOf(null, env));
  const secure = env.appUrl.startsWith("https://") ? "; Secure" : "";
  for (const name of [sessionCookie(env), SHORT]) response.headers.append("set-cookie", `${name}=; Path=/; Max-Age=0; SameSite=Lax${secure}${name === SHORT ? "" : "; HttpOnly"}`);
  return response;
}

// ---- a new database ------------------------------------------------------------------

const TOO_OFTEN = "Those were too many tries in a short time. Wait an hour, then try again.";

export async function countAttempt({ accounts }: Server, { userId }: Asking, what: "database" | "key") {
  if (!(await accounts.attempt(userId, what))) throw new Trouble("too-often", TOO_OFTEN);
}

type Saved = NonNullable<Keeper["database"]>;
interface Found {
  store: Store;
  database: Saved;
  holds: "nothing" | "yours" | "other";
}

/** The poolers of Supabase have a certificate that only Supabase vouches for. */
const OWN_CERTIFICATE = /\.supabase\.(com|co)$/;

/** Connects to an address that isn't saved yet. */
async function find(text: string, { keeper }: Asking, { env, storeOf }: Server): Promise<Found> {
  if (/^\s*libsql:|\.turso\.io\b/i.test(text)) checkOffered("sqlite");
  const { kind, host } = readAddress(text, { local: env.local });
  checkOffered(kind);
  const attempt = async (certified: boolean): Promise<Found> => {
    const database = { address: text.trim(), kind, host, certified };
    const store = await storeOf({ ...keeper, database });
    return { store, database, holds: await store.holds() };
  };
  try {
    return await attempt(true).catch((err) => {
      if (err instanceof DatabaseTrouble && err.why === "certificate" && OWN_CERTIFICATE.test(host)) return attempt(false);
      throw err;
    });
  } catch (err) {
    throw err instanceof DatabaseTrouble && err.cause instanceof Refused ? err.cause : err;
  }
}

export async function checkDatabase(address: string, asking: Asking, server: Server): Promise<DatabaseCheck> {
  await countAttempt(server, asking, "database");
  try {
    const { store, database, holds } = await find(address, asking, server);
    const { kind, host, certified } = database;
    return { ok: true, kind, host, holds, statements: (await store.ready()) ? [] : statementsFor(kind), certified };
  } catch (err) {
    if (err instanceof Trouble) return { ok: false, message: err.message };
    throw err;
  }
}

export async function chooseDatabase(request: Request, { address, erase, move }: DatabaseChoice, asking: Asking, server: Server): Promise<Response> {
  const { accounts, storeOf } = server;
  await countAttempt(server, asking, "database");
  const { store, database } = await find(address, asking, server);
  await store.setUp({ erase });
  if (!move || !asking.keeper.database) {
    await accounts.setDatabase(asking.userId, database);
    return json(await meNow(asking, server));
  }
  const old = await storeOf(asking.keeper);
  const [here, there] = [await lockIn(old), await lockIn(store)];
  if (here && there && here !== there)
    throw new Refused("That database has a memory of its own, locked with another passphrase. Moving would make it unreadable. Use an empty database, or disconnect this one first and then connect that one.");
  return lines(request, () => moving(request, old, store, async () => {
    await accounts.setDatabase(asking.userId, database);
    return meNow(asking, server);
  }));
}

/** Which lock the memory in a database has. It stays the same with a new passphrase, see LockedKey. */
async function lockIn(store: Store): Promise<string | null> {
  const [row] = await store.read("lock", ["key"]);
  try {
    return row?.body ? (JSON.parse(JSON.parse(new TextDecoder().decode(row.body))).id ?? null) : null;
  } catch {
    return null; // damaged, so there is nothing to lose
  }
}

/** A request that knew only the old address can still be on its way when it changes over. */
const LAST_ONES = 1_500;

/** Copies, then changes over, and then fetches what another tab saved in the old one in between. */
async function* moving(request: Request, from: Store, to: Store, changeOver: () => Promise<Me>): AsyncGenerator<string> {
  const steps: string[] = [];
  let [wake, stopped, failed] = [() => {}, false, null as unknown];
  const onStep = (step: unknown) => {
    if (stopped) throw new Error("The page is gone.");
    steps.push(JSON.stringify(step));
    wake();
  };
  let me: Me | null = null;
  let done = false;
  const work = (async () => {
    await from.copyTo(to, onStep);
    if (stopped) return;
    me = await changeOver();
    await new Promise((resolve) => setTimeout(resolve, LAST_ONES));
    await from.copyTo(to, () => {});
  })()
    .catch((err) => void (failed = err))
    .finally(() => {
      done = true;
      wake();
    });
  try {
    while (!done || steps.length) {
      if (steps.length) yield steps.shift()!;
      else await new Promise<void>((resolve) => ((wake = resolve), done && resolve()));
    }
    await work;
    // once it has changed over, that is what counts
    if (me) yield JSON.stringify({ me });
    else {
      note(request, failed);
      yield JSON.stringify({ problem: problemOf(failed).problem });
    }
  } finally {
    stopped = true;
  }
}
