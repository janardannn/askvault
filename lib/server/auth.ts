/** Signing in with Google, through Better Auth. It leaves nothing behind but a name, an email address and a session. */

import { betterAuth } from "better-auth";
import { prismaAdapter } from "@better-auth/prisma-adapter";
import { keyFrom } from "./crypto";
import type { ServerEnv } from "./env";
import type { PrismaClient } from "./generated/accounts/client";
import type { Person, Server } from "./request";

const HOUR = 3600;
const WEEK = 7 * 24 * HOUR;
/** Set by the page before signing in, on a computer that isn't one's own. */
export const SHORT = "askvault.short";
const SHORT_SESSION = 12 * HOUR;

const nameIn = (cookies: string | null | undefined, name: string) => new RegExp(`(?:^|;\\s*)${name.replace(/\./g, "\\.")}=1(?:;|$)`).test(cookies ?? "");

/** With this beginning, browsers take the cookie only from this very site and only encrypted. */
const prefixFor = (appUrl: string) => (appUrl.startsWith("https://") ? "__Host-askvault" : "askvault");
export const sessionCookie = ({ appUrl }: Pick<ServerEnv, "appUrl">) => `${prefixFor(appUrl)}.session_token`;

export const authSecret = ({ master }: Pick<ServerEnv, "master">) => keyFrom(master, "auth").toString("hex");

function better(env: ServerEnv, db: PrismaClient) {
  const secure = env.appUrl.startsWith("https://");
  return betterAuth({
    baseURL: env.appUrl,
    basePath: "/api/auth",
    secret: authSecret(env),
    trustedOrigins: [env.appUrl],
    database: prismaAdapter(db, { provider: "postgresql" }),
    socialProviders: {
      google: {
        clientId: env.googleId,
        clientSecret: env.googleSecret,
        prompt: "select_account",
        disableSignUp: !env.signUps,
        disableIdTokenSignIn: true,
        mapProfileToUser: (profile: { hd?: string }) => ({ hd: profile.hd ?? null, image: undefined }),
      },
    },
    user: { additionalFields: { hd: { type: "string", required: false } } },
    session: { expiresIn: WEEK, disableSessionRefresh: true, cookieCache: { enabled: false } },
    // the state of a sign-in is kept in a sealed cookie, so that strangers write nothing into the database
    account: { storeStateStrategy: "cookie", updateAccountOnSignIn: false, accountLinking: { enabled: false } },
    databaseHooks: {
      user: { create: { before: async (user) => ({ data: { ...user, image: null } }) } },
      account: {
        create: {
          before: async (account) => ({
            data: { ...account, accessToken: null, refreshToken: null, idToken: null, scope: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null },
          }),
        },
      },
      session: {
        create: {
          before: async (session, ctx) => {
            const short = nameIn(ctx?.headers?.get("cookie") ?? ctx?.request?.headers.get("cookie"), SHORT);
            return { data: { ...session, ipAddress: null, userAgent: null, ...(short && { expiresAt: new Date(Date.now() + SHORT_SESSION * 1000) }) } };
          },
        },
      },
    },
    // for each address a request comes from, and many people may share one
    rateLimit: { enabled: true, window: 60, max: 60, storage: "memory", customRules: { "/sign-in/social": { window: 60, max: 20 } } },
    advanced: { useSecureCookies: false, cookiePrefix: prefixFor(env.appUrl), defaultCookieAttributes: { secure, httpOnly: true, sameSite: "lax", path: "/" } },
    onAPIError: { errorURL: `${env.appUrl}/?problem=sign-in` },
    telemetry: { enabled: false },
    // its own messages can hold addresses and what Google sent
    logger: { level: "error", log: () => console.error("askvault: signing in failed") },
  });
}

export function googleSignIn(env: ServerEnv, db: PrismaClient): Pick<Server, "whoIs" | "signIn"> {
  const auth = better(env, db);
  const cookie = sessionCookie(env);

  return {
    async whoIs(request) {
      const cookies = request.headers.get("cookie");
      if (!cookies?.includes(`${cookie}=`)) return null;
      const found = await auth.api.getSession({ headers: new Headers({ cookie: cookies }) });
      if (!found) return null;
      const { id, name, email, emailVerified, hd } = found.user as typeof found.user & { hd?: string | null };
      return { id, name, email, hd: hd ?? null, verified: emailVerified, since: new Date(found.session.createdAt).getTime() } satisfies Person;
    },

    async signIn(request) {
      const answer = await auth.handler(request);
      const headers = new Headers(answer.headers);
      const [to, short] = [headers.get("location"), nameIn(request.headers.get("cookie"), SHORT)];
      if (to && answer.status >= 300 && answer.status < 400) headers.set("location", ownPage(to, env));
      else headers.delete("location"); // the way to Google is in the answer itself
      const cookies = answer.headers.getSetCookie();
      headers.delete("set-cookie");
      for (const set of cookies) {
        const isSession = set.startsWith(`${cookie}=`) && !/;\s*max-age=0/i.test(set);
        // without an end date, the browser forgets it when it is closed
        headers.append("set-cookie", short && isSession ? set.replace(/;\s*(max-age|expires)=[^;]*/gi, "") : set);
        if (short && isSession) headers.append("set-cookie", `${SHORT}=; Path=/; Max-Age=0; SameSite=Lax`);
      }
      return new Response(answer.body, { status: answer.status, headers });
    },
  };
}

/** Back from Google, only ever to a page of our own, and with a reason that the page knows. */
function ownPage(to: string, { appUrl }: ServerEnv): string {
  const url = new URL(to, appUrl);
  if (url.origin !== appUrl) return `${appUrl}/?problem=sign-in`;
  const error = url.searchParams.get("error");
  if (!error) return url.href;
  // they changed their mind at Google
  if (error === "access_denied") return `${appUrl}/`;
  return `${appUrl}/?problem=${/sign_?up/.test(error) ? "closed" : "sign-in"}`;
}
