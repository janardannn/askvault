/** Tests against real databases. Run them with `npm run test:databases`, which starts the databases and takes them away again. */
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: { include: ["tests/databases/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 60_000 },
});
