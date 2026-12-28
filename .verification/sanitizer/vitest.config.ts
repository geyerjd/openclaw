import { defineConfig } from "vitest/config";
import { sharedVitestConfig } from "../../test/vitest/vitest.shared.config.ts";
export default defineConfig({
  ...sharedVitestConfig,
  test: {
    ...sharedVitestConfig.test,
    name: "sanitizer",
    pool: "forks",
    isolate: true,
    runner: undefined,
    setupFiles: ["test/setup.env.ts"],
    fileParallelism: false,
    include: [
      "src/gateway/document-sanitizer-http.test.ts",
      "src/gateway/document-sanitizer-unit.test.ts",
      "src/gateway/document-sanitizer-real-owner.test.ts",
    ],
    coverage: {
      enabled: process.env.STRYKER_MUTATOR_ACTIVE !== "true",
      provider: "v8",
      include: [
        "src/gateway/server-http-request.ts",
        "src/gateway/document-sanitizer-http.ts",
        "src/gateway/document-sanitizer-policy.ts",
        "src/gateway/document-sanitizer-transport.ts",
      ],
      reporter: ["json"],
      reportsDirectory: "../sanitizer-coverage",
    },
  },
});
