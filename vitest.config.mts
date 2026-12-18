import { defineConfig } from "vitest/config";
import path from "node:path";
import dotenv from "dotenv";

dotenv.config({ path: ".env.local", quiet: true });

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, ".") } },
  test: { include: ["tests/**/*.test.ts", "evals/**/*.test.ts"], testTimeout: 180000, hookTimeout: 180000, fileParallelism: false },
});
