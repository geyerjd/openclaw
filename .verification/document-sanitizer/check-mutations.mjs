import fs from "node:fs";
const report = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const outcomes = {};
for (const file of Object.values(report.files))
  for (const mutant of file.mutants) outcomes[mutant.status] = (outcomes[mutant.status] || 0) + 1;
const blocked = ["Survived", "NoCoverage", "Timeout", "RuntimeError", "Pending"].filter(
  (status) => outcomes[status],
);
console.log(
  JSON.stringify({
    passed: blocked.length === 0,
    native_outcomes: outcomes,
    unresolved_outcomes: blocked,
  }),
);
if (!Object.keys(outcomes).length || blocked.length) process.exitCode = 1;
