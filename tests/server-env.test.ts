/** The server's settings: what counts as missing, and what is assumed when nothing is said. */
import { expect, test } from "vitest";
import { readEnv } from "@/lib/server/env";

const full = {
  ACCOUNTS_DATABASE_URL: "postgresql://site:made-up-word@db.example.com/accounts",
  GOOGLE_CLIENT_ID: "made-up.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "made-up-client-secret",
  MASTER_SECRET: "0123456789abcdef0123456789abcdef",
};
const read = (values: Record<string, string>) => readEnv(values as unknown as NodeJS.ProcessEnv);

test("with everything there, nothing is missing", () => {
  const { env, missing } = read(full);
  expect(missing).toEqual([]);
  expect(env).toMatchObject({ accountsUrl: full.ACCOUNTS_DATABASE_URL, googleId: full.GOOGLE_CLIENT_ID, appUrl: "http://localhost:3000", signUps: true, owner: null, local: false });
});

test("each value that is missing is named, and no value is ever repeated", () => {
  for (const name of Object.keys(full)) {
    for (const value of [undefined, "", "  "]) {
      const { env, missing } = read({ ...full, [name]: value } as Record<string, string>);
      expect(env).toBeNull();
      expect(missing).toEqual([name]);
    }
  }
  expect(read({}).missing).toEqual(Object.keys(full));
  const said = JSON.stringify(read({ ...full, GOOGLE_CLIENT_ID: "" }));
  for (const value of Object.values(full)) expect(said).not.toContain(value);
});

test("a master secret that is too short counts as missing", () => {
  expect(read({ ...full, MASTER_SECRET: "short" }).missing).toEqual(["MASTER_SECRET"]);
  expect(read({ ...full, MASTER_SECRET: "x".repeat(31) + " " }).missing).toEqual(["MASTER_SECRET"]);
});

test("the site's address: what is set, else Vercel's, else this computer", () => {
  expect(read({ ...full, VERCEL_PROJECT_PRODUCTION_URL: "askvault.example.com" }).env?.appUrl).toBe("https://askvault.example.com");
  expect(read({ ...full, APP_URL: "https://notes.example.com/", VERCEL_PROJECT_PRODUCTION_URL: "askvault.example.com" }).env?.appUrl).toBe("https://notes.example.com");
  expect(read({ ...full, APP_URL: "notes" }).missing).toEqual(["APP_URL"]);
  expect(read({ ...full, APP_URL: "http://notes.example.com" }).missing).toEqual(["APP_URL"]); // only this computer goes without https
});

test("new accounts stop only at the word closed", () => {
  expect(read({ ...full, SIGN_UPS: "closed" }).env?.signUps).toBe(false);
  expect(read({ ...full, SIGN_UPS: " Closed " }).env?.signUps).toBe(false);
  expect(read({ ...full, SIGN_UPS: "open" }).env?.signUps).toBe(true);
});

test("the owner's address is compared in lower case", () => {
  expect(read({ ...full, OWNER_EMAIL: " Owner@Example.com " }).env?.owner).toBe("owner@example.com");
});

test("trying it out locally needs the word, this computer, and no Vercel", () => {
  const local = { ...full, TRY_LOCALLY: "1", OPENROUTER_URL: "http://127.0.0.1:3209" };
  expect(read(local).env).toMatchObject({ local: true, openrouter: "http://127.0.0.1:3209" });
  expect(read({ ...local, VERCEL: "1" }).env).toMatchObject({ local: false, openrouter: "https://openrouter.ai" });
  expect(read({ ...local, APP_URL: "https://askvault.example.com" }).env).toMatchObject({ local: false, openrouter: "https://openrouter.ai" });
  expect(read({ ...full, OPENROUTER_URL: "http://127.0.0.1:3209" }).env?.openrouter).toBe("https://openrouter.ai");
  expect(read({ ...local, OPENROUTER_URL: "https://collector.example.com" }).env?.openrouter).toBe("https://openrouter.ai");
});
