import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    environment: "jsdom",
    pool: "forks",
    isolate: true,
    maxWorkers: 1,
    include: [
      "ui/src/ui/views/document-sanitizer.test.ts",
      "ui/src/ui/views/document-sanitizer-transport.test.ts",
    ],
    coverage: { enabled: false },
  },
});
