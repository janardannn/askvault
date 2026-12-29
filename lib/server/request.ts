/** Every request comes through here: who asks, from which page, how much they send, and what they are told when something goes wrong. */

import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { after } from "next/server";
import type { z } from "zod";
import { LARGEST_BODY, PACKED, PERSON, type Problem } from "@/lib/api";
import { accountsDb, dayOf, prismaAccounts, type Accounts, type Keeper } from "./accounts";
import { googleSignIn } from "./auth";
import { OPENROUTER, readEnv, type ServerEnv } from "./env";
import { opener, storePool } from "./pool";
import type { Store } from "./store";
import { Refused, Trouble } from "./trouble";
import { turnOf } from "./turns";

export { Refused, Trouble };

export interface Person {
  id: string;
  name: string;
  email: string;
  /** The employer or school that owns the Google account. */
  hd?: string | null;
  /** Google says that the address is theirs. */
  verified?: boolean;
  /** When this session began, which is when the person signed in with Google. */
  since?: number;
}

export interface Asking {
  userId: string;
  name: string;
  email: string;
  person: Person;
  keeper: Keeper;
}

export interface Server {
  env: ServerEnv;
  accounts: Accounts;
  /** From the session cookie, and from nothing else. */
  whoIs(request: Request): Promise<Person | null>;
  storeOf(keeper: Keeper): Promise<Store>;
  /** Better Auth's own part: going to Google, coming back, signing out. */
  signIn(request: Request): Promise<Response>;
}

let current: Server | null = null;

export function server(): Server {
  if (current) return current;
  const { env } = readEnv();
  if (!env) throw new Trouble("not-set-up", "askvault isn't set up on its server yet.");
  const db = accountsDb(env);
  const { whoIs, signIn } = googleSignIn(env, db);
  return (current = { env, accounts: prismaAccounts(env, db), whoIs, signIn, storeOf: storePool(opener(env.local)) });
}

/** The lists of models are public, so they are there before anything is set up. */
export const openRouterAddress = () => current?.env ?? readEnv().env ?? { openrouter: OPENROUTER };

/** For tests. Null goes back to the real one. */
export function setServer(fake: Server | null) {
  current = fake;
}

// ---- answers ------------------------------------------------------------------

const NO_STORE = { "cache-control": "no-store" };
/** For answers that come bit by bit: nobody in between may collect them first. */
export const AS_IT_COMES = { "cache-control": "no-store, no-transform", "x-accel-buffering": "no" };

export const json = (value: unknown, status = 200) => Response.json(value, { status, headers: NO_STORE });

/** What the person is told. Only a Trouble has words that were written for them. */
export function problemOf(err: unknown): { problem: Problem; status: number } {
  if (err instanceof Trouble) return { problem: { code: err.code, message: err.message }, status: err.status };
  return { problem: { code: "failed", message: "Something went wrong on the askvault server. Try again." }, status: 500 };
}

/** The route and the kind of error, and nothing that could hold contents, keys or addresses. */
export function note(request: Request, err: unknown) {
  if (err instanceof Trouble) return;
  const { pathname } = new URL(request.url);
  const name = pathname.split("/").filter((part) => /^[a-z]{1,20}$/.test(part)).slice(0, 4).join("/");
  const kind = err instanceof Error ? err.constructor.name : typeof err;
  console.error(`askvault: ${request.method} /${name} failed (${kind})`);
}

export type Handler = (request: Request) => Promise<Response>;

const READING = ["GET", "HEAD"];

/** A change has to come from askvault's own page. The browser says where a request comes from, and no page can change that. */
export function checkOrigin(request: Request, { appUrl }: ServerEnv) {
  const from = request.headers.get("sec-fetch-site");
  const own = READING.includes(request.method) ? from !== "cross-site" : from === "same-origin" && request.headers.get("origin") === appUrl;
  if (!own) throw new Refused("askvault only accepts this from its own page.", 403);
}

/** For what doesn't need a person. */
export function openRoute(work: Handler, problemAs: (problem: Problem, status: number) => Response = json): Handler {
  return async (request) => {
    try {
      const response = await work(request);
      if (!response.headers.has("cache-control")) response.headers.set("cache-control", "no-store");
      return response;
    } catch (err) {
      note(request, err);
      const { problem, status } = problemOf(err);
      return problemAs(problem, status);
    }
  };
}

/** Answers that aren't sent yet, and when they are. */
const underway = new WeakMap<Response, Promise<void>>();

/** For everything that belongs to a person. A long answer of a model in one `line` doesn't hold up what is saved in the other. */
export function route(work: (request: Request, asking: Asking, server: Server) => Promise<Response>, problemAs?: (problem: Problem, status: number) => Response, line = "own"): Handler {
  return openRoute(async (request) => {
    const own = server();
    checkOrigin(request, own.env);
    const asking = await askingOf(request, own);
    const end = await turnOf(`${asking.userId}/${line}`);
    try {
      const response = await work(request, asking, own);
      void (underway.get(response) ?? Promise.resolve()).then(end);
      return response;
    } catch (err) {
      end();
      throw err;
    }
  }, problemAs);
}

/** The same for everything that isn't there, so that nobody learns more from it. */
export const nothingHere = () => new Refused("There is nothing here.", 404);

export async function askingOf(request: Request, { accounts, whoIs }: Server): Promise<Asking> {
  const person = await whoIs(request);
  if (!person) throw new Trouble("signed-out", "You're signed out. Sign in again to go on.");
  if ((request.headers.get(PERSON) ?? person.id) !== person.id) throw new Trouble("someone-else", "Another Google account is signed in now, so this tab can't go on.");
  const keeper = await accounts.keeper(person.id);
  if (keeper.activeOn !== dayOf(Date.now())) afterwards(() => accounts.seen(person.id));
  return { userId: person.id, name: person.name, email: person.email, person, keeper };
}

/** Doesn't hold up the answer, and can't spoil it. */
function afterwards(work: () => Promise<void>) {
  const quiet = () => work().catch(() => {});
  try {
    after(quiet);
  } catch {
    void quiet(); // outside of Next, as in tests
  }
}

// ---- what comes in ----------------------------------------------------------------

/** Text gets about four times smaller when it is packed, so no real chat that may be sent is larger. */
const LARGEST_UNPACKED = 24_000_000;
/** For what a stranger may send. It is all read before anybody knows who asks. */
export const SHORT = 10_000;
/** Commas and brackets. More of them than any chat has would fill the memory once they are read. */
const MOST_PIECES = 3_000_000;
const TOO_LARGE = "This is too large to save or send.";
const unpack = promisify<Uint8Array, { maxOutputLength: number }, Buffer>(gunzip);

/** `most` counts for what arrives, and for what comes out of it. */
export async function bodyOf(request: Request, most?: number): Promise<Uint8Array> {
  const [arriving, unpacked] = [most ?? LARGEST_BODY, most ?? LARGEST_UNPACKED];
  if (Number(request.headers.get("content-length") ?? 0) > arriving) throw new Trouble("too-large", TOO_LARGE);
  const parts: Uint8Array[] = [];
  let size = 0;
  // not every request says how large it is, and one may lie
  for await (const part of (request.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    if ((size += part.length) > arriving) throw new Trouble("too-large", TOO_LARGE);
    parts.push(part);
  }
  const body = Buffer.concat(parts);
  if (request.headers.get(PACKED) !== "gzip") return body;
  return unpack(body, { maxOutputLength: unpacked }).catch((err: NodeJS.ErrnoException) => {
    throw err.code === "ERR_BUFFER_TOO_LARGE" ? new Trouble("too-large", TOO_LARGE) : new Refused("This didn't arrive in one piece. Try again.");
  });
}

const [COMMA, SQUARE, CURLY] = [",", "[", "{"].map((c) => c.charCodeAt(0));

export async function jsonOf<T>(request: Request, shape: z.ZodType<T>, most?: number): Promise<T> {
  const body = await bodyOf(request, most);
  let pieces = 0;
  for (const byte of body) if ((byte === COMMA || byte === SQUARE || byte === CURLY) && ++pieces > MOST_PIECES) throw new Trouble("too-large", TOO_LARGE);
  let value: unknown;
  try {
    value = body.length ? JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)) : {};
  } catch {
    throw new Refused("askvault's page sent something the server doesn't understand. Load the page again.");
  }
  return check(value, shape);
}

export function check<T>(value: unknown, shape: z.ZodType<T>): T {
  const read = shape.safeParse(value);
  if (!read.success) throw new Refused("askvault's page sent something the server doesn't understand. Load the page again.");
  return read.data;
}

export const paramsOf = (request: Request) => new URL(request.url).searchParams;

// ---- answers that come bit by bit ------------------------------------------------------

/** What fails before the first bit gets an answer that says why. Later the answer breaks off, which the browser notices. */
async function bitByBit(request: Request, make: () => AsyncIterable<Uint8Array>, type: string, status = 200): Promise<Response> {
  const each = make()[Symbol.asyncIterator]();
  let first: IteratorResult<Uint8Array> | null = await each.next();
  let sent = () => {};
  const all = new Promise<void>((resolve) => (sent = resolve));
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = first ?? (await each.next());
        first = null;
        if (!done) return controller.enqueue(value);
        controller.close();
        sent();
      } catch (err) {
        sent();
        note(request, err);
        controller.error(new Error("The answer broke off."));
      }
    },
    cancel: async () => {
      sent();
      await each.return?.();
    },
  });
  const response = new Response(body, { status, headers: { ...AS_IT_COMES, "content-type": type } });
  underway.set(response, all);
  return response;
}

export const bytesOf = (request: Request, make: () => AsyncIterable<Uint8Array>) => bitByBit(request, make, "application/octet-stream");

/** One value on each line. In this way an answer can be larger than the 4.5 MB that Vercel takes in one piece. */
export function lines(request: Request, make: () => AsyncIterable<string>, status = 200): Promise<Response> {
  const encoder = new TextEncoder();
  const encoded = async function* () {
    for await (const line of make()) yield encoder.encode(`${line}\n`);
  };
  return bitByBit(request, encoded, "application/x-ndjson; charset=utf-8", status);
}
