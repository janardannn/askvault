/** The way to OpenRouter: asks about a key, makes one with "Connect OpenRouter", passes questions on, and fetches the public lists of models. */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { PASSED_ON, type KeyCheck, type Problem } from "@/lib/api";
import type { Keeper } from "./accounts";
import { keyFrom, open, seal } from "./crypto";
import type { ServerEnv } from "./env";
import { AS_IT_COMES, bodyOf, json, nothingHere, Trouble, type Asking, type Server } from "./request";

const PATIENCE = 20_000;
const AWAY = "OpenRouter can't be reached right now. Try again in a minute.";

type Where = Pick<ServerEnv, "openrouter">;

/** OpenRouter never sends us on to another address, so an answer that does isn't from it. */
const ask = (env: Where, path: string, init: RequestInit = {}) => fetch(`${env.openrouter}/api/v1/${path}`, { redirect: "error", cache: "no-store", ...init });

// ---- the key ------------------------------------------------------------------------

export const KEY = /^[\x21-\x7e]{20,400}$/;

export async function checkKey(env: ServerEnv, value: string): Promise<KeyCheck & { expiresAt: number | null }> {
  const answer = (ok: boolean, rejected: boolean, summary: string, expiresAt: number | null = null) => ({ ok, rejected, summary, expiresAt });
  try {
    const response = await ask(env, "key", { headers: { authorization: `Bearer ${value}` }, signal: AbortSignal.timeout(PATIENCE) });
    if (response.status === 401 || response.status === 403) return answer(false, true, "OpenRouter rejected this key.");
    if (!response.ok) return answer(false, false, `OpenRouter answered with an error (${response.status}).`);
    const { data = {} } = (await response.json()) as { data?: { limit_remaining?: unknown; expires_at?: unknown } };
    const ends = typeof data.expires_at === "string" ? Date.parse(data.expires_at) : NaN;
    if (ends < Date.now()) return answer(false, true, "This key has ended. Connect OpenRouter again, or paste a new key.", ends);
    const left = data.limit_remaining;
    return answer(true, false, typeof left === "number" ? `The key works. $${left.toFixed(2)} left on its limit.` : "The key works.", Number.isFinite(ends) ? ends : null);
  } catch {
    return answer(false, false, "Couldn't reach OpenRouter to check the key.");
  }
}

// ---- Connect OpenRouter ----------------------------------------------------------------

const TEN_MINUTES = 600;
const DAYS = 90;
const LIMIT = 10; // dollars, and the person can change it on OpenRouter's page
export const BACK = "/api/connect/openrouter/callback";

const connectCookie = ({ appUrl }: ServerEnv) => `${appUrl.startsWith("https://") ? "__Secure-" : ""}askvault.connect`;
const cookieOf = (env: ServerEnv, value: string, seconds: number) =>
  `${connectCookie(env)}=${value}; Path=${BACK}; Max-Age=${seconds}; HttpOnly; SameSite=Lax${env.appUrl.startsWith("https://") ? "; Secure" : ""}`;

const goTo = (address: string, cookie: string) => new Response(null, { status: 302, headers: { location: address, "set-cookie": cookie, "cache-control": "no-store" } });

/** Off to OpenRouter. What has to be known on the way back waits in a sealed cookie, which opens only for this person. */
export function startConnecting(env: ServerEnv, userId: string): Response {
  const [verifier, state] = [randomBytes(32).toString("base64url"), randomBytes(24).toString("base64url")];
  const waiting = seal(keyFrom(env.master, "cookie"), `connect/${userId}`, Buffer.from(JSON.stringify({ verifier, state, until: Date.now() + TEN_MINUTES * 1000 })));
  const query = new URLSearchParams({
    callback_url: `${env.appUrl}${BACK}`,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    key_label: "askvault",
    limit: String(LIMIT),
    expiration: `${DAYS}-days`,
    state,
  });
  return goTo(`${env.openrouter}/auth?${query}`, cookieOf(env, Buffer.from(waiting).toString("base64url"), TEN_MINUTES));
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Back from OpenRouter, with a code that is worth a key. */
export async function finishConnecting(request: Request, { env, accounts }: Server, asking: Asking | null): Promise<Response> {
  const end = (how: string) => goTo(`${env.appUrl}/?${how}`, cookieOf(env, "", 0));
  const params = new URL(request.url).searchParams;
  const [code, state] = [params.get("code") ?? "", params.get("state") ?? ""];
  const sealed = new RegExp(`(?:^|;\\s*)${connectCookie(env)}=([\\w-]+)`).exec(request.headers.get("cookie") ?? "")?.[1];
  if (!asking || !sealed || !/^[\w.~+/=-]{1,1000}$/.test(code)) return end("problem=connect");
  try {
    const waiting = JSON.parse(open(keyFrom(env.master, "cookie"), `connect/${asking.userId}`, Buffer.from(sealed, "base64url")).toString()) as { verifier: string; state: string; until: number };
    if (waiting.until < Date.now() || !same(waiting.state, state) || !(await accounts.attempt(asking.userId, "key"))) return end("problem=connect");
    const response = await ask(env, "auth/keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, code_verifier: waiting.verifier, code_challenge_method: "S256" }),
      signal: AbortSignal.timeout(PATIENCE),
    });
    const { key } = response.ok ? ((await response.json()) as { key?: unknown }) : {};
    if (typeof key !== "string" || !KEY.test(key)) return end("problem=connect");
    const { expiresAt } = await checkKey(env, key);
    await accounts.setKey(asking.userId, { value: key, connected: true, expiresAt: expiresAt ?? Date.now() + DAYS * 86_400_000 });
    return end("connected=1");
  } catch {
    return end("problem=connect");
  }
}

// ---- passing on --------------------------------------------------------------------------

/** A problem of ours in OpenRouter's shape as well, so that the page can read both in the same way. */
export const asOpenRouter = (problem: Problem, status: number) => {
  const as = problem.code === "no-key" ? 401 : status;
  return json({ ...problem, error: { code: as, message: problem.message } }, as);
};

export async function passOn(request: Request, keeper: Keeper, env: ServerEnv): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/^\/api\/openrouter\//, "");
  if (!(PASSED_ON as readonly string[]).includes(path)) throw nothingHere();
  if (!keeper.key) throw new Trouble("no-key", "Connect OpenRouter or add a key first.");
  const body = await bodyOf(request);
  const response = await ask(env, path, {
    method: "POST",
    headers: { authorization: `Bearer ${keeper.key.value}`, "content-type": "application/json", "x-title": "askvault" },
    body: body as Uint8Array<ArrayBuffer>,
    signal: request.signal, // when the page goes, OpenRouter needn't go on either
  }).catch((): never => {
    throw new Trouble("failed", AWAY, 502);
  });
  const [type, wait] = [response.headers.get("content-type") ?? "", response.headers.get("retry-after")];
  return new Response(response.body, {
    status: response.status,
    // never anything that a browser would open as a page
    headers: { ...AS_IT_COMES, "content-type": /^(application\/json|text\/event-stream)\b/i.exec(type)?.[1].toLowerCase() ?? "text/plain; charset=utf-8", ...(wait && { "retry-after": wait }) },
  });
}

// ---- lists of models, which are public ------------------------------------------------------

const LIST = "models?sort=top-weekly&supported_parameters=tools";
const MODEL = /^[\w.-]+\/[\w.:-]+$/;
const [HOUR, FIVE_MINUTES, MINUTE] = [3_600_000, 300_000, 60_000];
const MOST_KEPT = 500;
const MOST_LOOKUPS = 120; // a minute, for all visitors of this server together
const FOR_THE_LIST = 20; // of these, or somebody who asks for made-up models could keep it from everyone

type Kept = { body: string; status: number; until: number };
const kept = new Map<string, Kept>();
const underway = new Map<string, Promise<Kept>>();
let lookups = { since: 0, count: 0 };

/** For tests. */
export function forgetModels() {
  kept.clear();
  lookups = { since: 0, count: 0 };
}

async function look(env: Where, path: string, time: number): Promise<Response> {
  const old = kept.get(path);
  if (old && old.until > Date.now()) return listed(old);
  const running = underway.get(path) ?? fetchList(env, path, time).finally(() => underway.delete(path));
  underway.set(path, running);
  try {
    return listed(await running);
  } catch (err) {
    if (old) return listed(old); // better than nothing
    throw err;
  }
}

async function fetchList(env: Where, path: string, time: number): Promise<Kept> {
  if (Date.now() - lookups.since > MINUTE) lookups = { since: Date.now(), count: 0 };
  if (lookups.count >= MOST_LOOKUPS - (path === LIST ? 0 : FOR_THE_LIST)) throw new Trouble("too-often", "askvault is very busy right now. Try again in a minute.");
  lookups.count++;
  const response = await ask(env, path, { signal: AbortSignal.timeout(PATIENCE) }).catch((): never => {
    throw new Trouble("failed", AWAY, 502);
  });
  if (!response.ok && response.status !== 404) throw new Trouble("failed", AWAY, 502);
  const text = await response.text();
  const found = { body: response.ok ? text : JSON.stringify({ error: { code: 404, message: "OpenRouter doesn't know this model." } }), status: response.status, until: Date.now() + time };
  kept.delete(path);
  kept.set(path, found);
  for (const oldest of kept.keys()) if (kept.size > MOST_KEPT && oldest !== LIST) kept.delete(oldest);
  return found;
}

const listed = ({ body, status, until }: Kept) => {
  const seconds = Math.max(1, Math.round((until - Date.now()) / 1000));
  return new Response(body, { status, headers: { "content-type": "application/json", "cache-control": status === 200 ? `public, max-age=0, s-maxage=${seconds}` : "no-store" } });
};

export const models = (env: Where) => look(env, LIST, HOUR);

export async function model(env: Where, id: string): Promise<Response> {
  if (id.length > 200 || !MODEL.test(id) || id.split("/").some((part) => /^\.+$/.test(part))) throw nothingHere();
  return look(env, `models/${id}/endpoints`, FIVE_MINUTES);
}
