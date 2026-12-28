import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(
  path.resolve(process.env.SANITIZER_QUALITY_TOOLS || "../quality-tools", "package.json"),
);
const parser = require("@typescript-eslint/parser");
const component = "ui/src/ui/views/document-sanitizer.ts";
const transport = "ui/src/ui/views/document-sanitizer-transport.ts";
const allowed = new Map([
  [component, new Set(["lit", "../../i18n/index.ts", "./document-sanitizer-transport.ts"])],
  [transport, new Set()],
]);
const graph = {};
for (const [file, imports] of allowed) {
  const ast = parser.parse(fs.readFileSync(file, "utf8"), { sourceType: "module" });
  graph[file] = [];
  function visit(node) {
    if (!node || typeof node !== "object") return;
    if (node.type === "ImportDeclaration") {
      const target = node.source.value;
      if (!imports.has(target)) throw new Error(`Forbidden dependency edge: ${file} -> ${target}`);
      graph[file].push(target);
    }
    if (node.type === "ImportExpression") throw new Error(`Unreviewed dynamic dependency: ${file}`);
    if (node.type === "CallExpression") {
      const callee = node.callee;
      if (callee.type === "Identifier" && ["require", "eval"].includes(callee.name))
        throw new Error(`Dynamic code dependency: ${file}`);
      if (callee.type === "Identifier" && callee.name === "fetch" && file !== transport)
        throw new Error(`Transport owner bypass: ${file}`);
      if (
        callee.type === "MemberExpression" &&
        callee.object.type === "Identifier" &&
        callee.object.name === "console"
      )
        throw new Error(`Document logging forbidden: ${file}`);
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(visit);
      else if (child && typeof child === "object") visit(child);
    }
  }
  visit(ast);
}
// The only internal edge is component -> transport, and transport has no imports.
if (graph[transport].length) throw new Error("Transport must remain a dependency leaf");
console.log(JSON.stringify({ passed: true, owner: "custom-ui sanitizer boundary", graph }));
