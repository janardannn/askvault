/** For Prisma's commands, which work on the accounts database. The running server doesn't read this. */

import { defineConfig } from "prisma/config";

// Migrations need a connection of their own, not one that a pooler shares out.
const url = process.env.ACCOUNTS_DATABASE_URL_UNPOOLED || process.env.ACCOUNTS_DATABASE_URL || "";

export default defineConfig({
  schema: "prisma/accounts/schema.prisma",
  migrations: { path: "prisma/accounts/migrations" },
  datasource: { url },
});
