/** Signing in and out, and what the account holds: the database and the OpenRouter key. */

import type { DatabaseCheck, DatabaseChoice, KeyCheck, Me, MoveStep, Problem } from "./api";
import { call, eachLine, ServerProblem } from "./remote";

/** Where people go when there is nothing to come back to. */
const HOME = "/";

/** Leaves the page for Google. With `short`, the session ends with the browser, or after 12 hours. */
export async function signIn({ short, back = HOME }: { short: boolean; back?: string }): Promise<string> {
  const safe = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `askvault.short=${short ? "1; max-age=900" : "; max-age=0"}; path=/; samesite=lax${safe}`;
  const response = await call("/api/auth/sign-in/social", {
    method: "POST",
    json: { provider: "google", callbackURL: back, errorCallbackURL: `${HOME}?problem=sign-in` },
  });
  const { url } = (await response.json()) as { url?: string };
  if (!url || new URL(url).protocol !== "https:") throw new ServerProblem("failed", "Google couldn’t be reached. Try again.");
  return url;
}
export const signOut = () => call("/api/auth/sign-out", { method: "POST", json: {} }).then(() => {});
export const signOutEverywhere = () => call("/api/me/sessions", { method: "DELETE" }).then(() => {});
/** `empty` also deletes everything askvault saved in the person's database. */
export const deleteAccount = (empty: boolean) => call("/api/me", { method: "DELETE", json: { empty } }).then(() => {});

export const checkDatabase = async (address: string): Promise<DatabaseCheck> =>
  (await call("/api/me/database/check", { method: "POST", json: { address } })).json();

/** `onStep` is called while everything is copied from the database before. */
export async function connectDatabase(choice: DatabaseChoice, onStep: (step: MoveStep) => void = () => {}): Promise<Me> {
  const response = await call("/api/me/database", { method: "PUT", json: choice });
  if (!choice.move) return response.json();
  let me: Me | null = null;
  await eachLine(response, (value) => {
    const line = value as MoveStep | { me: Me } | { problem: Problem };
    if ("problem" in line) throw new ServerProblem(line.problem.code, line.problem.message);
    if ("me" in line) me = line.me;
    else onStep(line);
  });
  if (!me) throw new ServerProblem("offline", "Moving stopped halfway. Your old database is still connected, with everything in it. Try again.");
  return me;
}
export const disconnectDatabase = async (): Promise<Me> => (await call("/api/me/database", { method: "DELETE" })).json();

export const saveKey = async (key: string): Promise<Me> => (await call("/api/me/key", { method: "PUT", json: { key } })).json();
export const checkKey = async (): Promise<KeyCheck> => (await call("/api/me/key")).json();
export const removeKey = async (): Promise<Me> => (await call("/api/me/key", { method: "DELETE" })).json();
/** Goes to OpenRouter, where the person makes a key for askvault, and comes back with it saved. */
export const CONNECT_OPENROUTER = "/api/connect/openrouter";

/** Leaving the page. In one place, so that tests can watch it. */
export const go = {
  to: (url: string) => location.assign(url),
  again: () => location.reload(),
};
