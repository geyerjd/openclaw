import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const filename = process.argv[2] ?? "../sanitizer-mutation.json";
const raw = fs.readFileSync(filename, "utf8");
const report = JSON.parse(raw);
const counts = {};
const mismatches = [];
const unresolved = [];
for (const [filename, file] of Object.entries(report.files)) {
  if (fs.readFileSync(path.resolve(filename), "utf8") !== file.source) mismatches.push(filename);
  for (const mutant of file.mutants) {
    counts[mutant.status] = (counts[mutant.status] ?? 0) + 1;
    if (mutant.status !== "Killed")
      unresolved.push({
        file: filename,
        id: mutant.id,
        status: mutant.status,
        mutator: mutant.mutatorName,
        location: mutant.location,
        reason: mutant.statusReason,
      });
  }
}
const receipt = {
  native_report: filename,
  sha256: crypto.createHash("sha256").update(raw).digest("hex"),
  counts,
  mismatches,
  unresolved,
  passed: unresolved.length === 0 && mismatches.length === 0,
};
console.log(JSON.stringify(receipt, null, 2));
if (!receipt.passed) process.exitCode = 1;
