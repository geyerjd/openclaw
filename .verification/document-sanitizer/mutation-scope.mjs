import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(
  path.resolve(process.env.SANITIZER_QUALITY_TOOLS || "../quality-tools", "package.json"),
);
const parser = require("@typescript-eslint/parser");
const file = "ui/src/ui/views/document-sanitizer.ts";
const baseline = ".verification/document-sanitizer/baseline/document-sanitizer.ts.txt";
const changed = JSON.parse(
  fs.readFileSync(".verification/document-sanitizer/evidence/legacy-outside-scope.json", "utf8"),
).changed_methods;
const ranges = [];
function visit(node) {
  if (!node || typeof node !== "object") return;
  if (
    ["MethodDefinition", "PropertyDefinition"].includes(node.type) &&
    changed.includes(node.key.name)
  )
    ranges.push([node.loc.start.line, node.loc.end.line]);
  for (const [key, child] of Object.entries(node)) {
    if (["loc", "range", "tokens", "comments"].includes(key)) continue;
    if (Array.isArray(child)) child.forEach(visit);
    else visit(child);
  }
}
visit(parser.parse(fs.readFileSync(file, "utf8"), { loc: true, sourceType: "module" }));
const diff = spawnSync("git", ["diff", "--no-index", "--unified=0", baseline, file], {
  encoding: "utf8",
});
if (![0, 1].includes(diff.status)) throw new Error(diff.stderr);
const lines = new Set();
for (const match of diff.stdout.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
  const start = Number(match[1]),
    count = match[2] === undefined ? 1 : Number(match[2]);
  for (let line = start; line < start + count; line++)
    if (ranges.some(([a, b]) => a <= line && line <= b)) lines.add(line);
}
const merged = [];
for (const line of [...lines].sort((a, b) => a - b)) {
  const prior = merged.at(-1);
  if (prior && prior[1] + 1 === line) prior[1] = line;
  else merged.push([line, line]);
}
if (!merged.length) throw new Error("Empty changed UI mutation scope");
const mutate = [
  "ui/src/ui/views/document-sanitizer-transport.ts",
  ...merged.map(([a, b]) => `${file}:${a}:0-${b + 1}:0`),
];
fs.writeFileSync(
  ".verification/document-sanitizer/evidence/mutation-scope.json",
  JSON.stringify(
    { baseline_sha256: "2cc324f03f5d877151337d66c8d213d231c0cfe3c9528699fe341ea61c2d46ca", mutate },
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
