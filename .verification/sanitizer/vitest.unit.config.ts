import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["src/gateway/document-sanitizer-unit.test.ts"],
    environment: "node",
    pool: "forks",
    maxWorkers: 1,
    isolate: true,
    coverage: { enabled: false },
  },
});
