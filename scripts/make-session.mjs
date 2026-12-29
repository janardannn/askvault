/**
 * Signs somebody in without Google, to try askvault in a browser. Only for an accounts database on this computer.
 *
 *   ACCOUNTS_DATABASE_URL=… MASTER_SECRET=… APP_URL=http://localhost:3201 node scripts/make-session.mjs [email] [name]
 *
 * Prints the cookie as JSON. The values have to be the same as those the server was started with.
 */

import { createHmac, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";

const { ACCOUNTS_DATABASE_URL: address = "", MASTER_SECRET: master = "", APP_URL: site = "http://localhost:3000" } = process.env;
const [email = "try@example.com", name = "Try Out"] = process.argv.slice(2);

const isHere = (url) => URL.canParse(url) && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
if (!isHere(address) || !isHere(site)) {
  console.error("This works only with an accounts database and a site on this computer.");
  process.exit(1);
}
if (master.length < 32) {
  console.error("MASTER_SECRET is missing or shorter than 32 characters.");
  process.exit(1);
}

const db = new pg.Client({ connectionString: address });
await db.connect();
const person = await db.query(
  `INSERT INTO "User" (id, name, email, "emailVerified", "updatedAt") VALUES ($1, $2, $3, true, now())
   ON CONFLICT (email) DO UPDATE SET name = excluded.name RETURNING id`,
  [randomUUID(), name, email.toLowerCase()],
);
const token = randomBytes(24).toString("base64url");
await db.query(`INSERT INTO "Session" (id, token, "userId", "expiresAt", "updatedAt") VALUES ($1, $2, $3, now() + interval '7 days', now())`, [randomUUID(), token, person.rows[0].id]);
await db.end();

// as Better Auth signs it, with the secret from lib/server/auth.ts
const secret = Buffer.from(hkdfSync("sha256", master, "askvault", "askvault/auth", 32)).toString("hex");
const value = encodeURIComponent(`${token}.${createHmac("sha256", secret).update(token).digest("base64")}`);
console.log(JSON.stringify({ name: "askvault.session_token", value, url: site, inTheConsole: `document.cookie = "askvault.session_token=${value}; path=/; max-age=604800"` }, null, 2));
