import original from "./stryker.config.mjs";
const { vitest, ...config } = original;
export default {
  ...config,
  plugins: [],
  testRunner: "command",
  coverageAnalysis: "off",
  commandRunner: {
    command:
      "node node_modules/vitest/vitest.mjs run --config .verification/sanitizer/vitest.unit.config.ts",
  },
  thresholds: { high: 100, low: 100, break: 100 },
  jsonReporter: { fileName: "../sanitizer-command-native.json" },
  tempDirName: "../sanitizer-command-stryker",
};
