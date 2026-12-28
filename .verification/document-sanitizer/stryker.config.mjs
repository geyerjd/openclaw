import fs from "node:fs";
const { mutate } = JSON.parse(
  fs.readFileSync(".verification/document-sanitizer/evidence/mutation-scope.json", "utf8"),
);
export default {
  plugins: ["../quality-tools/node_modules/@stryker-mutator/vitest-runner/dist/src/index.js"],
  ignorePatterns: [".claude/**", ".agents/**", ".artifacts/**", "skills/**"],
  mutate,
  testRunner: "vitest",
  coverageAnalysis: "perTest",
  concurrency: 1,
  vitest: {
    pool: "forks",
    configFile: ".verification/document-sanitizer/vitest.mutation.config.ts",
  },
  reporters: ["clear-text", "json"],
  jsonReporter: { fileName: "../custom-ui-mutation.json" },
  tempDirName: "../custom-ui-stryker",
  timeoutMS: 10000,
  timeoutFactor: 1.5,
  thresholds: { high: 100, low: 100, break: 100 },
  incremental: true,
  incrementalFile: "../custom-ui-stryker-incremental.json",
};
