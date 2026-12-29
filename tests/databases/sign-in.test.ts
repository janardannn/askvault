/** Signing in all the way, with a real accounts database and a stand-in for Google. */
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { GET, POST } from "@/app/api/auth/[...all]/route";
import * as me from "@/app/api/me/route";
import type { Me } from "@/lib/api";
import { accountsDb, prismaAccounts } from "@/lib/server/accounts";
import { googleSignIn } from "@/lib/server/auth";
import { setServer } from "@/lib/server/request";
import { ask, SITE, testEnv } from "../server-fakes";

const { TEST_POSTGRES_PORT: port, TEST_PASSWORD: password } = process.env;
const accountsUrl = `postgresql://postgres:${password}@127.0.0.1:${port}/sign_in`;
const there = test.runIf(port);
const env = testEnv({ accountsUrl });
const db = () => accountsDb(env);

const setUp = (more = {}) => {
  const now = { ...env, ...more };
  setServer({ env: now, accounts: prismaAccounts(now, db()), ...googleSignIn(now, db()), storeOf: () => Promise.reject(new Error("not here")) });
};

const google = vi.fn<typeof fetch>();
beforeAll(() => {
  if (!port) return;
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: { ...process.env, ACCOUNTS_DATABASE_URL: accountsUrl, ACCOUNTS_DATABASE_URL_UNPOOLED: "" }, stdio: "ignore" });
  vi.stubGlobal("fetch", google);
  setUp();
});
afterAll(async () => port && (await db().$disconnect()));

const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const SECRET_TOKENS = ["ya29.access-token-made-up", "1//refresh-token-made-up"];

let visitor = 0;
/** The whole way, as a browser goes it. */
async function signIn(profile: Record<string, unknown>, extra = "") {
  const started = await POST(ask(null, "POST", "/api/auth/sign-in/social", { json: { callbackURL: "/" }, headers: { "x-forwarded-for": `203.0.113.${++visitor}` } }));
  const state = new URL((await started.json()).url).searchParams.get("state");
  const cookie = [...started.headers.getSetCookie().map((c) => c.split(";")[0]), extra].filter(Boolean).join("; ");
  const idToken = `${part({ alg: "RS256" })}.${part({ iss: "https://accounts.google.com", aud: "made-up-id", exp: Math.floor(Date.now() / 1000) + 600, email_verified: true, picture: "https://lh3.googleusercontent.com/p", ...profile })}.${part("x")}`;
  google.mockImplementation(async () => Response.json({ access_token: SECRET_TOKENS[0], refresh_token: SECRET_TOKENS[1], id_token: idToken, expires_in: 3600, scope: "openid email profile", token_type: "Bearer" }));
  const back = await GET(ask(null, "GET", `/api/auth/callback/google?code=good&state=${state}`, { headers: { cookie, "sec-fetch-site": "cross-site", "user-agent": "Marked-Browser", "x-forwarded-for": "198.51.100.9" } }));
  const cookies = back.headers.getSetCookie();
  return { location: back.headers.get("location"), cookies, session: cookies.find((c) => /session_token=[^;]/.test(c)) };
}
const meWith = async (session = "") => (await (await me.GET(ask(null, "GET", "/api/me", { headers: { cookie: session.split(";")[0] } }))).json()) as Me;

there("a new person gets an account and a session of 7 days, and nothing of Google's is kept", async () => {
  const { location, session } = await signIn({ sub: "g-1", email: "Made.Up@Example.com", name: "Made Up" });
  expect(location).toBe(`${SITE}/`);
  expect(session).toMatch(/^__Host-askvault\.session_token=(?=.*Max-Age=604800)(?=.*HttpOnly)(?=.*Secure)(?=.*SameSite=Lax)(?=.*Path=\/)/i);
  expect((await meWith(session)).person).toEqual({ id: expect.any(String), name: "Made Up", email: "made.up@example.com", work: false });

  const [users, accounts, sessions] = [await db().user.findMany(), await db().account.findMany(), await db().session.findMany()];
  expect(users).toMatchObject([{ image: null, hd: null, emailVerified: true }]);
  expect(accounts).toMatchObject([{ providerId: "google", accountId: "g-1", accessToken: null, refreshToken: null, idToken: null, scope: null, accessTokenExpiresAt: null }]);
  expect(sessions).toMatchObject([{ ipAddress: null, userAgent: null }]);
  expect(sessions[0].expiresAt.getTime() - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
  expect(JSON.stringify([users, accounts, sessions, await db().verification.findMany()])).not.toMatch(/made-up|Marked|198\.51|googleusercontent/);

  // the second time it is the same person, and still nothing is kept
  await signIn({ sub: "g-1", email: "made.up@example.com", name: "Made Up" });
  expect(await db().user.count()).toBe(1);
  expect(JSON.stringify(await db().account.findMany())).not.toMatch(/token-made-up/);
});

there("a work account is known by its owner", async () => {
  const { session } = await signIn({ sub: "g-2", email: "someone@school.example.com", name: "Someone", hd: "school.example.com" });
  expect((await meWith(session)).person?.work).toBe(true);
});

there("on a computer that isn't one's own, 12 hours, and gone when the browser closes", async () => {
  const { session, cookies } = await signIn({ sub: "g-3", email: "short@example.com", name: "Short" }, "askvault.short=1");
  expect(session).not.toMatch(/max-age|expires/i);
  expect(session).toMatch(/HttpOnly/i);
  expect(cookies.find((c) => c.startsWith("askvault.short="))).toMatch(/Max-Age=0/);
  const { userId } = await db().account.findFirstOrThrow({ where: { accountId: "g-3" } });
  const [{ expiresAt }] = await db().session.findMany({ where: { userId } });
  expect(Math.abs(expiresAt.getTime() - Date.now() - 12 * 3_600_000)).toBeLessThan(60_000);
  expect((await meWith(session)).person?.name).toBe("Short");
});

there("another Google account with the same address doesn't get into the first one", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const { location, session } = await signIn({ sub: "g-other", email: "made.up@example.com", name: "Somebody Else" });
  expect([location, session]).toEqual([`${SITE}/?problem=sign-in`, undefined]);
  expect(await db().account.count({ where: { accountId: "g-other" } })).toBe(0);
  quiet.mockRestore();
});

there("while sign-ups are closed, only those who have an account get in", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  setUp({ signUps: false });
  const stranger = await signIn({ sub: "g-4", email: "new@example.com", name: "New" });
  expect([stranger.location, stranger.session]).toEqual([`${SITE}/?problem=closed`, undefined]);
  expect(await db().user.count({ where: { email: "new@example.com" } })).toBe(0);
  expect((await signIn({ sub: "g-1", email: "made.up@example.com", name: "Made Up" })).session).toBeTruthy();
  setUp();
  quiet.mockRestore();
});

there("signing out ends the session, here or everywhere, and an old cookie is worth nothing", async () => {
  const [one, two] = [await signIn({ sub: "g-5", email: "five@example.com", name: "Five" }), await signIn({ sub: "g-5", email: "five@example.com", name: "Five" })];
  const out = await POST(ask(null, "POST", "/api/auth/sign-out", { headers: { cookie: one.session!.split(";")[0] } }));
  expect(out.status).toBe(200);
  expect(out.headers.getSetCookie().join()).toMatch(/session_token=;.*Max-Age=0/i);
  expect((await meWith(one.session)).person).toBeNull();
  expect((await meWith(two.session)).person?.name).toBe("Five");

  const token = decodeURIComponent(two.session!.split(";")[0].split("=").slice(1).join("="));
  expect((await meWith(`__Host-askvault.session_token=${encodeURIComponent(`${token.split(".")[0]}.${"A".repeat(43)}=`)}`)).person).toBeNull();
  await db().session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
  expect((await meWith(two.session)).person).toBeNull();
});
