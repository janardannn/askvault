/**
 * Live model catalogue from OpenRouter's public list (no key needed).
 *
 * The last good list is cached in localStorage, so the app opens instantly and
 * keeps working when OpenRouter can't be reached. "Best free" follows the most
 * used free model that is actually working, and every change is announced
 * through `notice` before the next message goes out.
 */

import { levelsIn, prettifyId, tierFor, type Effort, type Tier } from "./models";

export const AUTO_FREE = "auto:free";

const CATALOG_URL =
  "https://openrouter.ai/api/v1/models?sort=top-weekly&supported_parameters=tools";
const CACHE_KEY = "askvault.catalog.v1";
const BEST_KEY = "askvault.bestFree.v1";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_AGE = 3 * HOUR;
const MIN_FREE_CONTEXT = 64_000;
const EXPIRY_MARGIN = 14 * DAY;
const CHALLENGE_PERIOD = 3 * DAY;
const REFUSED_FOR = 7 * DAY;
const UPTIME_CANDIDATES = 8;

export interface CatalogModel {
  id: string;
  label: string;
  provider: string;
  inCost: number; // $ per 1M input tokens
  outCost: number; // $ per 1M output tokens
  context: number;
  quality: number | null; // Artificial Analysis intelligence index
  rank: number; // 1 = most used this week
  createdAt: number; // ms
  expiresAt: string | null;
  free: boolean;
  tier: Tier;
  // missing in lists saved by an earlier version, which means no
  fixedForm?: boolean; // can be held to a JSON schema
  paidStorage?: boolean; // charges extra for keeping what it read, to reuse it
  sees?: boolean; // can look at pictures
  efforts?: Effort[]; // how long it can be asked to think, from least to most
  usualEffort?: Effort; // when it isn't asked
  longest?: number; // the most tokens in one answer
  long?: { above: number; inCost: number; outCost: number }[]; // what it costs when this many or more are sent at once, the shortest first
  holding?: { short: number; long?: number }; // the price of sending text that is then held, where that costs extra
  held?: number; // the price of text it still holds
}

export interface Uptime {
  day: number;
  recent: number;
}

export interface BestFreeState {
  current: string | null;
  challenger: string | null;
  challengerSince: number | null;
}

export type ChangeReason =
  | "first"
  | "gone"
  | "down"
  | "expiring"
  | "refused"
  | "better";

export interface BestFreeChange {
  from: string | null;
  to: string;
  reason: ChangeReason;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Turn OpenRouter's response into the models askvault can actually use. */
export function parseCatalog(raw: any[]): CatalogModel[] {
  const out: CatalogModel[] = [];
  for (const m of raw ?? []) {
    const id = m?.id;
    if (typeof id !== "string" || !id.includes("/")) continue;
    // aliases and routers hide which model (and company) receives the notes
    if (id.startsWith("~") || id.startsWith("openrouter/")) continue;
    // ":batch", ":tee" and friends duplicate a model that is already listed
    const variant = id.split(":")[1];
    if (variant && variant !== "free") continue;
    const outputs = m.architecture?.output_modalities;
    if (Array.isArray(outputs) && !outputs.includes("text")) continue;

    const inCost = perMillion(m.pricing?.prompt);
    const outCost = perMillion(m.pricing?.completion);
    if (inCost === null || outCost === null) continue;

    const [provider, ...rest] = String(m.name ?? "").split(": ");
    const quality = m.benchmarks?.artificial_analysis?.intelligence_index;
    out.push({
      id,
      label:
        (rest.join(": ") || provider || prettifyId(id)).replace(/ \(free\)$/i, ""),
      provider: rest.length ? provider : id.split("/")[0],
      inCost,
      outCost,
      context: m.context_length || 32_000,
      quality: typeof quality === "number" ? quality : null,
      rank: out.length + 1,
      createdAt: (m.created ?? 0) * 1000,
      expiresAt: m.expiration_date ?? null,
      free: inCost === 0 && outCost === 0,
      tier: tierFor(inCost, outCost),
      fixedForm: !!m.supported_parameters?.includes?.("structured_outputs"),
      paidStorage: (perMillion(m.pricing?.input_cache_write) ?? 0) > 0,
      sees: !!m.architecture?.input_modalities?.includes?.("image"),
      ...levelsIn(m.reasoning),
      ...(m.top_provider?.max_completion_tokens > 0 && { longest: Number(m.top_provider.max_completion_tokens) }),
      ...longPrices(m.pricing?.overrides),
      ...heldPrices(m.pricing),
    });
  }
  return out;
}

/** Some models charge more for every token once a request is long, in one step or in several. */
function longPrices(overrides: unknown): Pick<CatalogModel, "long"> {
  const long = (Array.isArray(overrides) ? overrides : []).flatMap((o) => {
    const [above, inCost, outCost] = [Number(o?.min_prompt_tokens), perMillion(o?.prompt), perMillion(o?.completion)];
    return above > 0 && inCost !== null && outCost !== null ? [{ above, inCost, outCost }] : [];
  });
  return long.length ? { long: long.sort((a, b) => a.above - b.above) } : {};
}

/** What holding text costs, and text that is still held. */
function heldPrices(pricing: any): Pick<CatalogModel, "holding" | "held"> {
  const [short, long, held] = [perMillion(pricing?.input_cache_write), perMillion(pricing?.input_cache_write_1h), perMillion(pricing?.input_cache_read)];
  return { ...(short && { holding: { short, ...(long && { long }) } }), ...(held !== null && { held }) };
}

/** The prices per million tokens for a request of this length. `above` is set when it is so long that it costs more. */
export function pricesFor({ inCost, outCost, long }: CatalogModel, tokens: number): { inCost: number; outCost: number; above: number | null } {
  return long?.filter((l) => tokens >= l.above).at(-1) ?? { inCost, outCost, above: null };
}

function perMillion(price: unknown): number | null {
  const n = parseFloat(String(price));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1e6 * 1000) / 1000;
}

export function expiresSoon(m: CatalogModel, now: number): boolean {
  if (!m.expiresAt) return false;
  const at = new Date(m.expiresAt).getTime();
  return Number.isFinite(at) && at - now < EXPIRY_MARGIN;
}

export function isHealthy(u: Uptime | undefined): boolean {
  return !!u && u.day >= 90 && u.recent >= 80;
}

/**
 * Decide which free model "Best free" points at. A working model is only
 * replaced after another has led on checks at least three days apart, so small
 * ranking wobbles never move people's notes to a different company.
 */
export function chooseBestFree(
  models: CatalogModel[],
  uptime: Record<string, Uptime>,
  prev: BestFreeState,
  now: number,
  refused: ReadonlySet<string> = new Set(),
): { state: BestFreeState; change: BestFreeChange | null } {
  if (models.length === 0) return { state: prev, change: null };

  const usable = models.filter(
    (m) =>
      m.free &&
      m.context >= MIN_FREE_CONTEXT &&
      !expiresSoon(m, now) &&
      !refused.has(m.id),
  );
  const healthy = usable.filter((m) => isHealthy(uptime[m.id]));
  // with no uptime data at all, usage is the best signal left
  const pool = healthy.length ? healthy : usable.filter((m) => !uptime[m.id]);
  const top = [...pool].sort((a, b) => a.rank - b.rank)[0];

  const current = models.find((m) => m.id === prev.current);
  let problem: ChangeReason | null = null;
  if (!prev.current) problem = "first";
  else if (refused.has(prev.current)) problem = "refused";
  else if (!current) problem = "gone";
  else if (expiresSoon(current, now)) problem = "expiring";
  else if (uptime[current.id] && !isHealthy(uptime[current.id])) problem = "down";

  const switchTo = (id: string, reason: ChangeReason) => ({
    state: { current: id, challenger: null, challengerSince: null },
    change: { from: prev.current, to: id, reason },
  });

  if (problem) {
    if (!top || top.id === prev.current) return { state: prev, change: null };
    return switchTo(top.id, problem);
  }
  if (!top || top.id === prev.current) {
    return {
      state: { current: prev.current, challenger: null, challengerSince: null },
      change: null,
    };
  }
  if (prev.challenger !== top.id || prev.challengerSince === null) {
    return {
      state: { current: prev.current, challenger: top.id, challengerSince: now },
      change: null,
    };
  }
  if (now - prev.challengerSince >= CHALLENGE_PERIOD)
    return switchTo(top.id, "better");
  return { state: prev, change: null };
}

// ---- shared state ----------------------------------------------------------

export interface CatalogState {
  models: CatalogModel[];
  fetchedAt: number | null;
  failed: boolean; // the last refresh failed; `models` is the last good list
  best: BestFreeState;
  notice: BestFreeChange | null;
}

const EMPTY_BEST: BestFreeState = {
  current: null,
  challenger: null,
  challengerSince: null,
};

const INITIAL: CatalogState = {
  models: [],
  fetchedAt: null,
  failed: false,
  best: EMPTY_BEST,
  notice: null,
};

let state: CatalogState = INITIAL;
let refused: Record<string, number> = {};
let hydrated = false;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function setState(patch: Partial<CatalogState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function getCatalogState(): CatalogState {
  return state;
}
export function getServerCatalogState(): CatalogState {
  return INITIAL;
}
export function subscribeCatalog(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode or full: the cache is only a convenience */
  }
}

function hydrate() {
  if (hydrated) return;
  hydrated = true;
  const cached = readJson<{ models: CatalogModel[]; fetchedAt: number }>(CACHE_KEY);
  const best = readJson<{
    best: BestFreeState;
    notice: BestFreeChange | null;
    refused: Record<string, number>;
  }>(BEST_KEY);
  refused = best?.refused ?? {};
  const models = Array.isArray(cached?.models) ? cached.models : [];
  // a list from an earlier version doesn't say which models see pictures or can think longer: use it, but fetch again now
  const complete = models.some((m) => m.efforts !== undefined);
  setState({
    models,
    fetchedAt: complete ? (cached?.fetchedAt ?? null) : null,
    best: best?.best ?? EMPTY_BEST,
    notice: best?.notice ?? null,
  });
}

function saveBest() {
  writeJson(BEST_KEY, { best: state.best, notice: state.notice, refused });
}

async function fetchUptime(id: string): Promise<Uptime | null> {
  try {
    const res = await fetch(`https://openrouter.ai/api/v1/models/${id}/endpoints`);
    if (!res.ok) return null;
    const endpoints: any[] = (await res.json())?.data?.endpoints ?? [];
    const best = (key: string) => {
      const seen = endpoints
        .map((e) => e?.[key])
        .filter((n): n is number => typeof n === "number");
      return seen.length ? Math.max(...seen) : null;
    };
    const day = best("uptime_last_1d");
    const recent = best("uptime_last_30m");
    if (day === null && recent === null) return null;
    return { day: day ?? recent!, recent: recent ?? day! };
  } catch {
    return null;
  }
}

async function updateBestFree(now = Date.now()) {
  const ids = state.models
    .filter((m) => m.free && m.context >= MIN_FREE_CONTEXT)
    .slice(0, UPTIME_CANDIDATES)
    .map((m) => m.id);
  const cur = state.best.current;
  if (cur && !ids.includes(cur) && state.models.some((m) => m.id === cur)) ids.push(cur);

  const uptime: Record<string, Uptime> = {};
  await Promise.all(
    ids.map(async (id) => {
      const u = await fetchUptime(id);
      if (u) uptime[id] = u;
    }),
  );

  refused = Object.fromEntries(
    Object.entries(refused).filter(([, at]) => now - at < REFUSED_FOR),
  );
  const { state: best, change } = chooseBestFree(
    state.models,
    uptime,
    state.best,
    now,
    new Set(Object.keys(refused)),
  );
  // the very first pick isn't a change, so there is nothing to announce
  setState({ best, ...(change && change.from ? { notice: change } : {}) });
  saveBest();
}

/** Fetch the list again. Never throws: on failure the last good list stays. */
export function refreshCatalog(force = false): Promise<void> {
  hydrate();
  if (inFlight) return inFlight;
  const fresh = state.fetchedAt !== null && Date.now() - state.fetchedAt < MAX_AGE;
  if (!force && fresh && state.best.current) return Promise.resolve();
  inFlight = (async () => {
    try {
      const res = await fetch(CATALOG_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const models = parseCatalog((await res.json())?.data);
      if (models.length === 0) throw new Error("empty list");
      const fetchedAt = Date.now();
      setState({ models, fetchedAt, failed: false });
      writeJson(CACHE_KEY, { models, fetchedAt });
      await updateBestFree(fetchedAt);
    } catch {
      setState({ failed: true });
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/** Resolve once a list is available (cached or fetched). */
export async function ensureCatalog(): Promise<void> {
  hydrate();
  if (state.models.length > 0) {
    void refreshCatalog();
    return;
  }
  await refreshCatalog();
}

/** Keep the list fresh while the app is open. Returns a stop function. */
export function startCatalog(): () => void {
  void refreshCatalog();
  const tick = () => {
    if (document.visibilityState === "visible") void refreshCatalog();
  };
  const timer = setInterval(tick, HOUR);
  document.addEventListener("visibilitychange", tick);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", tick);
  };
}

export function dismissNotice() {
  setState({ notice: null });
  saveBest();
}

/** The free model can't honour the no-training rule: move on to the next one. */
export async function markRefused(id: string): Promise<string | null> {
  refused = { ...refused, [id]: Date.now() };
  await updateBestFree();
  return state.best.current === id ? null : state.best.current;
}

export function findModel(id: string): CatalogModel | undefined {
  return state.models.find((m) => m.id === id);
}

/** The real model id behind a saved preference ("Best free" or a fixed id). */
export function resolveModel(pref: string): string {
  return pref === AUTO_FREE ? (state.best.current ?? AUTO_FREE) : pref;
}

export function labelFor(id: string): string {
  if (id === AUTO_FREE) return "Best free";
  return findModel(id)?.label ?? prettifyId(id);
}

/** Test hook: forget everything held in memory. */
export function resetCatalogForTests() {
  state = INITIAL;
  refused = {};
  hydrated = false;
  inFlight = null;
}
