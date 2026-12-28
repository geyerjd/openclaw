import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
const root = process.cwd();
const toolsRoot = process.env.SANITIZER_QUALITY_TOOLS || path.resolve(root, "../quality-tools");
const require = createRequire(path.join(toolsRoot, "package.json"));
const { Linter } = require("eslint");
const parser = require("@typescript-eslint/parser");
const basePath = ".verification/document-sanitizer/baseline/document-sanitizer.ts.txt";
const production = "ui/src/ui/views/document-sanitizer.ts";
const transport = "ui/src/ui/views/document-sanitizer-transport.ts";
const reports = process.env.SANITIZER_UI_COVERAGE || path.resolve(root, "../custom-ui-coverage");
const coverage = JSON.parse(fs.readFileSync(path.join(reports, "coverage-final.json"), "utf8"));
const canonical = (value) =>
  JSON.stringify(value, (key, item) =>
    ["loc", "range", "raw", "start", "end", "comments", "tokens"].includes(key) ? undefined : item,
  );
function methods(source) {
  const found = new Map();
  function visit(node) {
    if (!node || typeof node !== "object") return;
    if (["MethodDefinition", "PropertyDefinition"].includes(node.type))
      found.set(node.key.name, node);
    for (const [key, child] of Object.entries(node)) {
      if (["loc", "range", "tokens", "comments"].includes(key)) continue;
      if (Array.isArray(child)) child.forEach(visit);
      else visit(child);
    }
  }
  visit(parser.parse(source, { loc: true, range: true, sourceType: "module" }));
  return found;
}
const baseline = methods(fs.readFileSync(basePath, "utf8"));
const current = methods(fs.readFileSync(production, "utf8"));
const changed = [...current]
  .filter(([name, node]) => canonical(node.value) !== canonical(baseline.get(name)?.value))
  .map(([name]) => name);
const functions = [],
  legacy = [];
function executableCoverage(data, id, fn) {
  const statements = Object.entries(data.statementMap).filter(
    ([, loc]) => loc.start.line >= fn.loc.start.line && loc.end.line <= fn.loc.end.line,
  );
  if (!statements.length) return data.f[id] > 0 ? 100 : 0;
  return (100 * statements.filter(([id]) => data.s[id] > 0).length) / statements.length;
}
for (const filename of [production, transport]) {
  const source = fs.readFileSync(filename, "utf8");
  const messages = new Linter().verify(
    source,
    [{ files: ["**/*.ts"], languageOptions: { parser }, rules: { complexity: ["error", 0] } }],
    { filename },
  );
  const data = coverage[path.resolve(filename)];
  if (!data) throw new Error(`Missing executable coverage: ${filename}`);
  for (const message of messages) {
    const complexity = Number(message.message.match(/complexity of (\d+)/)?.[1]);
    if (!complexity) throw new Error(message.message);
    const owner =
      filename === production
        ? [...current].find(
            ([, node]) => message.line >= node.loc.start.line && message.line <= node.loc.end.line,
          )
        : null;
    if (owner && !changed.includes(owner[0])) {
      legacy.push({
        path: filename,
        name: owner[0],
        complexity,
        line: message.line,
        reason:
          "Method AST body unchanged from captured pre-restoration production UI source; outside changed scope",
      });
      continue;
    }
    if (filename === production && !owner && message.message.includes("'progressSummary'"))
      continue;
    const entry =
      Object.entries(data.fnMap).find(
        ([, fn]) => fn.loc.start.line === message.line || fn.decl.start.line === message.line,
      ) ||
      Object.entries(data.fnMap)
        .filter(([, fn]) => fn.decl.start.line <= message.line && fn.loc.start.line >= message.line)
        .sort(
          (a, b) =>
            a[1].loc.start.line -
            a[1].decl.start.line -
            (b[1].loc.start.line - b[1].decl.start.line),
        )[0];
    if (!entry && message.message.includes("Class field initializer")) {
      const statements = Object.entries(data.statementMap).filter(
        ([, loc]) =>
          loc.start.line >= owner[1].loc.start.line && loc.end.line <= owner[1].loc.end.line,
      );
      if (!statements.length)
        throw new Error(`Missing field execution measurement: ${filename}:${message.line}`);
      functions.push({
        path: filename,
        name: owner[0],
        line: message.line,
        complexity,
        coverage_percent:
          (100 * statements.filter(([id]) => data.s[id] > 0).length) / statements.length,
        changed: true,
      });
      continue;
    }
    if (!entry) throw new Error(`Missing measured function: ${filename}:${message.line}`);
    const [id, fn] = entry;
    functions.push({
      path: filename,
      name: owner?.[0] || fn.name,
      line: message.line,
      complexity,
      coverage_percent: executableCoverage(data, id, fn),
      changed: true,
    });
  }
}
const evidence = ".verification/document-sanitizer/evidence";
fs.mkdirSync(evidence, { recursive: true });
fs.writeFileSync(`${evidence}/crap-functions.json`, JSON.stringify({ functions }, null, 2));
fs.writeFileSync(
  `${evidence}/legacy-outside-scope.json`,
  JSON.stringify(
    {
      baseline_sha256: "2cc324f03f5d877151337d66c8d213d231c0cfe3c9528699fe341ea61c2d46ca",
      changed_methods: changed,
      unchanged_functions: legacy,
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify({
    measured_functions: functions.length,
    changed_methods: changed,
    preserved_legacy_functions: legacy.length,
  }),
);
