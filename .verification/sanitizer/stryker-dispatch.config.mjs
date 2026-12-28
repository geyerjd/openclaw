import config from "./stryker-command.config.mjs";
export default {
  ...config,
  commandRunner: {
    command:
      "node node_modules/vitest/vitest.mjs run --config .verification/sanitizer/vitest.config.ts --coverage.enabled=false",
  },
  mutate: ["src/gateway/server-http-request.ts:366:0-378:0"],
  jsonReporter: { fileName: "../sanitizer-dispatch-mutation.json" },
  tempDirName: "../sanitizer-dispatch-stryker",
};
