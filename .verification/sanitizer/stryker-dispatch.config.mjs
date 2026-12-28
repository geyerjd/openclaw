import config from "./stryker.config.mjs";
export default {
  ...config,
  mutate: ["src/gateway/server-http-request.ts:366:0-378:0"],
  jsonReporter: { fileName: "../sanitizer-dispatch-mutation.json" },
  tempDirName: "../sanitizer-dispatch-stryker",
};
