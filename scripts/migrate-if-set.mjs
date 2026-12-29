/** Brings the accounts database up to date during a build. A preview on Vercel, or a build without a database, leaves it alone. */

import { spawnSync } from "node:child_process";

const { ACCOUNTS_DATABASE_URL, VERCEL, VERCEL_ENV } = process.env;

if (!ACCOUNTS_DATABASE_URL) console.log("No ACCOUNTS_DATABASE_URL, so the accounts database stays as it is.");
else if (VERCEL && VERCEL_ENV !== "production") console.log("Not a production build, so the accounts database stays as it is.");
else {
  const { status } = spawnSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit", shell: process.platform === "win32" });
  process.exit(status ?? 1);
}
