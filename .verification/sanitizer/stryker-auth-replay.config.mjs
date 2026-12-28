import config from "./stryker-command.config.mjs";
export default {
  ...config,
  mutate: ["src/gateway/document-sanitizer-http.ts:27:0-30:0"],
  jsonReporter: { fileName: "../sanitizer-auth-replay-native.json" },
  tempDirName: "../sanitizer-auth-replay-stryker",
};
