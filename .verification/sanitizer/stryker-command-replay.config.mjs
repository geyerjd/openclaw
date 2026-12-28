import config from "./stryker.config.mjs";
export default {
  ...config,
  plugins: [],
  testRunner: "command",
  coverageAnalysis: "off",
  commandRunner: {
    command:
      "node node_modules/vitest/vitest.mjs run --config .verification/sanitizer/vitest.unit.config.ts",
  },
  mutate: ["src/gateway/document-sanitizer-transport.ts:54:36-54:50"],
  jsonReporter: { fileName: "../sanitizer-command-replay-native.json" },
  tempDirName: "../sanitizer-command-replay-stryker",
};
