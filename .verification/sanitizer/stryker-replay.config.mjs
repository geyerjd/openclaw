import config from "./stryker.config.mjs";
export default {
  ...config,
  coverageAnalysis: "off",
  mutate: ["src/gateway/document-sanitizer-transport.ts:54:36-54:50"],
  jsonReporter: { fileName: "../sanitizer-replay-native.json" },
  tempDirName: "../sanitizer-replay-stryker",
};
