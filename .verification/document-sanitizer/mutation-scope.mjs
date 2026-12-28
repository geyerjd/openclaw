import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
const file = "ui/src/ui/views/document-sanitizer.ts";
const baseline = ".verification/document-sanitizer/baseline/document-sanitizer.ts.txt";
const digest = "2cc324f03f5d877151337d66c8d213d231c0cfe3c9528699fe341ea61c2d46ca";
if (crypto.createHash("sha256").update(fs.readFileSync(baseline)).digest("hex") !== digest)
  throw Error("Baseline source changed");
const diff = spawnSync("git", ["diff", "--no-index", "--unified=0", baseline, file], {
  encoding: "utf8",
});
if (![0, 1].includes(diff.status)) throw Error(diff.stderr);
const lines = new Set();
for (const match of diff.stdout.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
  const start = Number(match[1]),
    count = match[2] === undefined ? 1 : Number(match[2]);
  for (let line = start; line < start + count; line++) lines.add(line);
}
const merged = [];
for (const line of [...lines].sort((a, b) => a - b)) {
  const prior = merged.at(-1);
  if (prior && prior[1] + 1 === line) prior[1] = line;
  else merged.push([line, line]);
}
if (!merged.length) throw Error("Empty changed UI mutation scope");
const mutate = [
  "ui/src/ui/views/document-sanitizer-transport.ts",
  ...merged.map(([a, b]) => `${file}:${a}:0-${b + 1}:0`),
];
fs.writeFileSync(
  ".verification/document-sanitizer/evidence/mutation-scope.json",
  JSON.stringify(
    {
      baseline_sha256: digest,
      scope: "Every actual changed line, including module constants and field initializers",
      mutate,
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify({
    changed_line_ranges: merged.length,
    helper_scope: "complete new transport module",
  }),
);
