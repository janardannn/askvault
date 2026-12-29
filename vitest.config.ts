import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  oxc: { jsx: { runtime: "automatic" } },
  // the ones for real databases have a configuration of their own
  test: { include: ["tests/**/*.test.{ts,tsx}"], exclude: [...configDefaults.exclude, "tests/databases/**"], testTimeout: 10_000 },
});
