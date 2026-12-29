/** Signing in, with the real Better Auth, up to the point where Google takes over. Nothing here needs a database. */
import { gzipSync } from "node:zlib";
import { beforeEach, expect, test, vi } from "vitest";
import { GET, POST } from "@/app/api/auth/[...all]/route";
import { googleSignIn } from "@/lib/server/auth";
import type { PrismaClient } from "@/lib/server/generated/accounts/client";
import { setServer } from "@/lib/server/request";
import { ask, fakeServer, SITE, testEnv } from "./server-fakes";

const touched: string[] = [];
/** Strangers must not be able to write into the accounts database, or to make it work. */
const untouched = new Proxy({}, {
  get: (_, model) =>
    /^[a-z]/.test(String(model)) && model !== "then"
      ? new Proxy({}, { get: (__, work) => () => (touched.push(`${String(model)}.${String(work)}`), Promise.reject(new Error("The database was used."))) })
      : undefined,
}) as PrismaClient;

const setUp = (more = {}) => {
  const env = testEnv(more);
  setServer({ ...fakeServer("/nowhere", {}, env), ...googleSignIn(env, untouched) });
};
beforeEach(() => {
  touched.length = 0;
  setUp();
});

let visitor = 0;
const start = (json: unknown = {}, headers: Record<string, string> = {}) => POST(ask(null, "POST", "/api/auth/sign-in/social", { json, headers: { "x-forwarded-for": `198.51.100.${++visitor % 250}`, ...headers } }));

test("signing in leads to Google, and asks for a name and an address only", async () => {
  const response = await start({ callbackURL: "/" });
  expect(response.status).toBe(200);
  const url = new URL((await response.json()).url);
  expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: "made-up-id", redirect_uri: `${SITE}/api/auth/callback/google`, prompt: "select_account", response_type: "code", code_challenge_method: "S256" });
  expect(url.searchParams.get("scope")!.split(" ").sort()).toEqual(["email", "openid", "profile"]);
  expect(url.href).not.toContain("google-secret");
  const cookies = response.headers.getSetCookie();
  expect(cookies.length).toBeGreaterThan(0);
  for (const cookie of cookies) expect(cookie).toMatch(/^__Host-askvault\.[^;]+;(?=.*Path=\/)(?=.*HttpOnly)(?=.*Secure)(?=.*SameSite=Lax)/i);
  expect(touched).toEqual([]);
});

test("only from askvault's own page", async () => {
  for (const headers of [{ origin: "https://evil.example.com" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "" }, { origin: "" }] as Record<string, string>[]) expect((await start({}, headers)).status).toBe(403);
});

test("the way back leads nowhere but to askvault", async () => {
  const backTo = async (callbackURL: unknown) => {
    const response = await start({ callbackURL });
    if (response.status !== 200) return response.status;
    const { url } = await response.json();
    const cookie = response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    // the person says no at Google, which leads back without anything else being needed
    const back = await GET(ask(null, "GET", `/api/auth/callback/google?error=access_denied&state=${new URL(url).searchParams.get("state")}`, { headers: { cookie, "sec-fetch-site": "cross-site" } }));
    return back.headers.get("location");
  };
  for (const odd of ["//evil.example.com", "/\\evil.example.com", "https://evil.example.com", "javascript:alert(1)", "/%0d%0aX: 1", "/ok\r\nX-Evil: 1", "\t//evil.example.com"]) expect(await backTo(odd)).toBe(`${SITE}/`);
  expect(await backTo("x".repeat(501))).toBe(400);
  expect(await backTo({ evil: true })).toBe(400);
});

test("what else the browser sends has no say", async () => {
  const response = await start({ provider: "github", callbackURL: "/", errorCallbackURL: "https://evil.example.com", newUserCallbackURL: "https://evil.example.com", scopes: ["https://www.googleapis.com/auth/drive"], idToken: { token: "x" }, requestSignUp: true }, { host: "evil.example.com", "x-forwarded-host": "evil.example.com", "x-forwarded-proto": "http" });
  const { url } = await response.json();
  expect(url).toContain("accounts.google.com");
  expect(decodeURIComponent(url)).not.toMatch(/evil|drive/);
});

test("a stranger can't make the server unpack or read more than a short question", async () => {
  const send = (body: BodyInit, headers = {}) => POST(ask(null, "POST", "/api/auth/sign-in/social", { body, headers: { "x-forwarded-for": "203.0.113.5", ...headers } }));
  const long = JSON.stringify({ callbackURL: "/", x: "[]".repeat(1_000_000) });
  expect((await send(long)).status).toBe(413);
  expect((await send(gzipSync(long), { "x-askvault-packed": "gzip" })).status).toBe(413);
  expect((await send(gzipSync('{"callbackURL":"/"}'), { "x-askvault-packed": "gzip" })).status).toBe(200);
});

test("coming back without a sign-in that was started here ends on our own page", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const query of ["", "?code=abc", "?code=abc&state=made-up", "?error=access_denied", "?error=%3Cscript%3E&state=x", "?state=a&state=b&code[]=x"]) {
    const back = await GET(ask(null, "GET", `/api/auth/callback/google${query}`, { headers: { "sec-fetch-site": "cross-site" } }));
    expect([query, back.status]).toEqual([query, 302]);
    expect(back.headers.get("location")).toBe(`${SITE}/?problem=sign-in`);
  }
  for (const [said] of quiet.mock.calls) expect(said).toBe("askvault: signing in failed");
  quiet.mockRestore();
  expect(touched).toEqual([]);
});

test("nothing else of Better Auth can be reached", async () => {
  const paths = ["get-session", "list-sessions", "update-user", "delete-user", "link-social", "list-accounts", "get-access-token", "refresh-token", "account-info", "error", "ok", "sign-up/email", "sign-in/email", "callback/github", "callback/google/x", "sign-in/social/", "Sign-In/Social", "revoke-sessions", "change-email", "../me"];
  for (const path of paths) {
    expect([path, (await GET(ask(null, "GET", `/api/auth/${path}`))).status]).toEqual([path, 404]);
    expect([path, (await POST(ask(null, "POST", `/api/auth/${path}`, { json: {} }))).status]).toEqual([path, 404]);
  }
  expect((await POST(ask(null, "POST", "/api/auth/callback/google", { json: { code: "x", state: "y" } }))).status).toBe(404);
});

test("many tries from one place have to wait", async () => {
  const from = { "x-forwarded-for": "192.0.2.77" };
  let last = 200;
  for (let i = 0; i < 100 && last === 200; i++) last = (await start({}, from)).status;
  expect(last).toBe(429);
  expect((await start()).status).toBe(200);
});

test("a made-up cookie is nobody", async () => {
  const { whoIs } = googleSignIn(testEnv(), untouched);
  for (const cookie of ["", "a=b", "__Host-askvault.session_token=", "__Host-askvault.session_token=abc", "__Host-askvault.session_token=abc.def", "__Host-askvault.session_token=%E0%A4%A", "askvault.session_token=abc", "better-auth.session_token=abc.def"])
    expect(await whoIs(ask(null, "GET", "/api/me", { headers: { cookie } }))).toBeNull();
  expect(await whoIs(ask(null, "GET", "/api/me", { headers: { authorization: "Bearer abc" } }))).toBeNull();
  expect(touched).toEqual([]);
});
