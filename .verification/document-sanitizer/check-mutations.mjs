import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assessMutationReport, sourceHash } from "./mutation-verdict.mjs";

const directory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = fs.realpathSync(path.resolve(directory, "../.."));
const raw = fs.readFileSync(process.argv[2], "utf8");
const approvedRaw = fs.readFileSync(
  path.join(directory, "evidence/approved-ui-mutation-exceptions.json"),
  "utf8",
);
const inventoryRaw = fs.readFileSync(
  path.join(directory, "evidence/native-mutation-inventory.json"),
  "utf8",
);
if (
  sourceHash(approvedRaw) !== "c1bfa10bf74dca33455fad6e10a9eee1be47930ab9d5ff9d78ac5515ed0599ff"
) {
  throw new Error("Exact principal-approved exception manifest changed");
}
const inventory = JSON.parse(inventoryRaw);
if (
  sourceHash(inventoryRaw) !== "02d811950bb8472c05068c859a399583edb980bb852f2c840650f9de6e3e7dd4"
) {
  throw new Error("Original native inventory changed");
}
const minimumMtime = Number(process.argv[3]);
if (
  !Number.isFinite(minimumMtime) ||
  minimumMtime <= 0 ||
  fs.statSync(process.argv[2]).mtimeMs < minimumMtime
) {
  throw new Error("Native report predates this run");
}
const result = assessMutationReport(JSON.parse(raw), {
  readSource: (filename) => {
    const target = fs.realpathSync(path.resolve(projectRoot, filename));
    if (!target.startsWith(projectRoot + path.sep)) {
      throw new Error("Source file escapes the checker-owned project root");
    }
    return fs.readFileSync(target, "utf8");
  },
  inventory,
  exceptions: JSON.parse(approvedRaw),
});
console.log(
  JSON.stringify(
    { ...result, native_sha256: sourceHash(raw), raw_native_report_unchanged: true },
    null,
    2,
  ),
);
if (!result.passed) {
  process.exitCode = 1;
}
