export default {
  plugins: ["../quality-tools/node_modules/@stryker-mutator/vitest-runner/dist/src/index.js"],
  ignorePatterns: [".claude/**", ".agents/**", ".artifacts/**", "skills/**"],
  mutate: [
    "src/gateway/document-sanitizer-http.ts",
    "src/gateway/document-sanitizer-policy.ts",
    "src/gateway/document-sanitizer-transport.ts",
  ],
  testRunner: "vitest",
  coverageAnalysis: "perTest",
  concurrency: 1,
  vitest: { pool: "forks", configFile: ".verification/sanitizer/vitest.config.ts" },
  reporters: ["clear-text", "json"],
  jsonReporter: { fileName: "../sanitizer-mutation.json" },
  tempDirName: "../sanitizer-stryker",
  timeoutMS: 10000,
  timeoutFactor: 1.5,
  thresholds: { high: 80, low: 60, break: 80 },
};
