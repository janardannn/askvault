/** The headers of every page, and which addresses they are left out for. */
import { unstable_doesMiddlewareMatch as matches } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { expect, test } from "vitest";
import { config, middleware, policy } from "@/middleware";
import vercel from "@/vercel.json";

const on = (path: string) => middleware(new NextRequest(`https://askvault.example.com${path}`));
const rules = (text: string) => Object.fromEntries(text.split("; ").map((rule) => [rule.split(" ")[0], rule.split(" ").slice(1).join(" ")]));

test("only our own scripts run, and a page talks to nobody else", () => {
  const response = on("/");
  const { "script-src": scripts, ...others } = rules(response.headers.get("content-security-policy")!);
  expect(scripts).toMatch(/^'self' 'nonce-[\w+/=]{20,}' 'strict-dynamic' 'wasm-unsafe-eval'$/);
  expect(others).toEqual({
    "default-src": "'self'",
    "connect-src": "'self'",
    "img-src": "'self' data: blob:",
    "style-src": "'self' 'unsafe-inline'",
    "font-src": "'self'",
    "worker-src": "'self' blob:",
    "object-src": "'none'",
    "base-uri": "'none'",
    "frame-ancestors": "'none'",
    "form-action": "'self'",
  });
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("permissions-policy")).toBe("camera=(), microphone=(), geolocation=()");
  expect(response.headers.get("strict-transport-security")).toMatch(/^max-age=\d{8}/);
});

test("the number is new each time, and Next gets to know it", () => {
  const all = Array.from({ length: 50 }, () => on("/").headers);
  const numbers = all.map((headers) => /'nonce-([^']+)'/.exec(headers.get("content-security-policy")!)![1]);
  expect(new Set(numbers).size).toBe(50);
  expect(all[0].get("x-middleware-request-content-security-policy")).toContain(numbers[0]);
});

test("a browser can't bring a number of its own", () => {
  const headers = { "content-security-policy": "script-src 'nonce-evil'", "x-nonce": "evil" };
  const response = middleware(new NextRequest("https://askvault.example.com/", { headers }));
  expect(JSON.stringify([...response.headers])).not.toContain("evil");
});

test("eval is for development only", () => {
  expect(policy("n", true)).toContain("'unsafe-eval'");
  expect(policy("n", false)).not.toContain("'unsafe-eval'");
});

test("pages and answers have them, and fixed files and Vercel's own addresses are left alone", () => {
  const has = (url: string) => matches({ config, url });
  for (const url of ["/", "/about", "/api/me", "/api/openrouter/chat/completions", "/_next/image", "/_vercelx"]) expect([url, has(url)]).toEqual([url, true]);
  for (const url of ["/_vercel/insights/script.js", "/_vercel/insights/view", "/_vercel/speed-insights/script.js", "/_next/static/chunks/main.js"]) expect([url, has(url)]).toEqual([url, false]);
});

test("the server runs beside the accounts database, and stops when the page goes", () => {
  expect(vercel.regions).toEqual(["sin1"]);
  expect(vercel.functions).toEqual({ "app/api/openrouter/**/*": { supportsCancellation: true } });
});
