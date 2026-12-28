import original from "./stryker.config.mjs";
const { vitest, ...config } = original;
export default {
  ...config,
  concurrency: 4,
  incremental: false,
  plugins: [],
  testRunner: "command",
  coverageAnalysis: "off",
  commandRunner: {
    command:
      "CI=1 node node_modules/vitest/vitest.mjs run --config .verification/document-sanitizer/vitest.mutation.config.ts --update=false",
  },
  jsonReporter: { fileName: "../custom-ui-mutation-command-native.json" },
  tempDirName: "../custom-ui-command-stryker",
  incrementalFile: "../custom-ui-command-incremental.json",
};
