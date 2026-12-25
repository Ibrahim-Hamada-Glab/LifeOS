import path from "node:path";
import { defineConfig } from "vitest/config";

const root = path.resolve(import.meta.dirname, "..");

export default defineConfig({
  root,
  resolve: { alias: { "@": path.join(root, "src") } },
  test: { include: ["mcp/**/*.test.ts", "src/app/api/backup/**/*.test.ts"] },
});
