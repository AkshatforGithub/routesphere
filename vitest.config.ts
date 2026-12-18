import { defineConfig } from "vitest/config";
import path from "node:path";
import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, ".") } },
  test: { testTimeout: 180000, hookTimeout: 180000, fileParallelism: false },
});
