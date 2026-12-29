/** Signing in and out. Only the three requests that askvault's page makes get through to Better Auth. */

import { z } from "zod";
import { checkOrigin, jsonOf, nothingHere, openRoute, server, SHORT, Trouble } from "@/lib/server/request";
import type { ServerEnv } from "@/lib/server/env";

const wish = z.object({ callbackURL: z.string().max(500).optional() });

const pathOf = (request: Request) => new URL(request.url).pathname.replace(/^\/api\/auth\//, "");

/** A page of ours to come back to, or the first one. */
function ownPath(path: string | undefined, appUrl: string): string {
  if (!path || !/^\/(?![/\\])[\w./?=&%#-]*$/.test(path)) return "/";
  return new URL(path, appUrl).origin === appUrl ? path : "/";
}

/** Made anew, so that nothing else the browser sends has a say. */
function plain(request: Request, { appUrl }: ServerEnv, body?: unknown): Request {
  const { pathname, search } = new URL(request.url);
  const headers = new Headers({ origin: appUrl, ...(body !== undefined && { "content-type": "application/json" }) });
  for (const name of ["cookie", "x-forwarded-for"]) if (request.headers.has(name)) headers.set(name, request.headers.get(name)!);
  return new Request(`${appUrl}${pathname}${search}`, { method: request.method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

export const GET = openRoute(async (request) => {
  if (pathOf(request) !== "callback/google") throw nothingHere();
  const { env, signIn } = server();
  const answer = await signIn(plain(request, env));
  return answer.headers.has("location") ? answer : new Response(null, { status: 302, headers: { location: `${env.appUrl}/?problem=sign-in` } });
});

export const POST = openRoute(async (request) => {
  const path = pathOf(request);
  if (path !== "sign-in/social" && path !== "sign-out") throw nothingHere();
  const { env, signIn } = server();
  checkOrigin(request, env);
  const body = path === "sign-out" ? {} : { provider: "google", callbackURL: ownPath((await jsonOf(request, wish, SHORT)).callbackURL, env.appUrl) };
  const answer = await signIn(plain(request, env, body));
  if (answer.status === 429) throw new Trouble("too-often", "Those were too many tries in a short time. Wait a minute, then try again.");
  if (!answer.ok) throw new Trouble("failed", "That didn't work. Try again.");
  return answer;
});
