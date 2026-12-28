import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(path.resolve("../quality-tools/package.json"));
const { Linter } = require("eslint");
const parser = require("@typescript-eslint/parser");
const coverage = JSON.parse(fs.readFileSync("../sanitizer-coverage/coverage-final.json", "utf8"));
function statementCoverage(data, fn) {
  const statements = Object.entries(data.statementMap).filter(
    ([, loc]) => loc.start.line >= fn.loc.start.line && loc.end.line <= fn.loc.end.line,
  );
  if (!statements.length)
    return data.f[Object.keys(data.fnMap).find((id) => data.fnMap[id] === fn)] > 0 ? 100 : 0;
  return (statements.filter(([id]) => data.s[id] > 0).length * 100) / statements.length;
}
const functions = [];
for (const file of [
  "server-http-request",
  "document-sanitizer-http",
  "document-sanitizer-policy",
  "document-sanitizer-transport",
]) {
  const filename = `src/gateway/${file}.ts`;
  const messages = new Linter().verify(
    fs.readFileSync(filename, "utf8"),
    [{ files: ["**/*.ts"], languageOptions: { parser }, rules: { complexity: ["error", 0] } }],
    { filename },
  );
  const data = coverage[path.resolve(filename)];
  if (!data) throw Error(`Missing coverage ${filename}`);
  for (const message of messages) {
    if (file === "server-http-request") {
      const lines = fs.readFileSync(filename, "utf8").split("\n");
      if (
        !lines
          .slice(message.line - 1, message.line + 2)
          .join("\n")
          .includes('import("./document-sanitizer-http.js")')
      )
        continue;
    }
    const complexity = Number(message.message.match(/complexity of (\d+)/)?.[1]);
    if (!complexity) throw Error(message.message);
    const entry = Object.entries(data.fnMap).find(
      ([, fn]) => fn.loc.start.line === message.line || fn.decl.start.line === message.line,
    );
    if (!entry) throw Error(`Missing measured function ${filename}:${message.line}`);
    const [id, fn] = entry;
    functions.push({
      path: filename,
      name: fn.name,
      line: message.line,
      complexity,
      coverage_percent: statementCoverage(data, fn),
      changed: true,
    });
  }
}
fs.mkdirSync(".verification/sanitizer/evidence", { recursive: true });
fs.writeFileSync(
  ".verification/sanitizer/evidence/crap-functions.json",
  JSON.stringify({ functions }, null, 2),
);
console.log(functions);
