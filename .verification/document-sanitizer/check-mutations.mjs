import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const raw = fs.readFileSync(process.argv[2], "utf8");
const report = JSON.parse(raw),
  outcomes = {},
  unresolved = [],
  mismatches = [];
for (const [filename, file] of Object.entries(report.files)) {
  if (fs.readFileSync(path.resolve(filename), "utf8") !== file.source) mismatches.push(filename);
  for (const mutant of file.mutants) {
    outcomes[mutant.status] = (outcomes[mutant.status] || 0) + 1;
    if (mutant.status !== "Killed") unresolved.push({ file: filename, ...mutant });
  }
}
const passed = Object.keys(outcomes).length > 0 && !unresolved.length && !mismatches.length;
console.log(
  JSON.stringify(
    {
      passed,
      native_sha256: crypto.createHash("sha256").update(raw).digest("hex"),
      native_outcomes: outcomes,
      unresolved,
      mismatches,
    },
    null,
    2,
  ),
);
if (!passed) process.exitCode = 1;
