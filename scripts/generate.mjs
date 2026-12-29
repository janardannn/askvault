/** Makes the five Prisma clients: one for the accounts database, and one for each kind of database a person can bring. */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const schemas = ["accounts/schema", "store/postgresql", "store/mysql", "store/sqlite", "store/sqlserver"];

const run = promisify(execFile);
const results = await Promise.allSettled(schemas.map((name) => run("npx", ["prisma", "generate", "--schema", `prisma/${name}.prisma`], { shell: process.platform === "win32", env: { ...process.env, CHECKPOINT_DISABLE: "1" } })));
const failed = results.flatMap((r, i) => (r.status === "rejected" ? [`${schemas[i]}: ${r.reason.stderr || r.reason.message}`] : []));
if (failed.length) {
  console.error(failed.join("\n"));
  process.exit(1);
}
console.log(`Made ${schemas.length} database clients.`);
