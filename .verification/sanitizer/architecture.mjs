import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(path.resolve("../quality-tools/package.json"));
const parser = require("@typescript-eslint/parser");
const allowed = {
  "document-sanitizer-http": [
    "node:http",
    "../shared/operator-scope-compat.js",
    "./http-auth-utils.js",
    "./document-sanitizer-policy.js",
    "./document-sanitizer-transport.js",
  ],
  "document-sanitizer-policy": ["node:http"],
  "document-sanitizer-transport": ["node:buffer", "node:http", "./document-sanitizer-policy.js"],
};
function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  if (typeof node.type === "string") visit(node);
  for (const [key, child] of Object.entries(node)) if (key !== "parent") walk(child, visit);
}
function inspect(module, text) {
  const imports = [];
  const ast = parser.parse(text, { sourceType: "module" });
  walk(ast, (node) => {
    if (node.type === "ImportDeclaration" || node.type === "ImportExpression") {
      const name = node.source?.value;
      assert(allowed[module].includes(name), `Forbidden dependency ${module}: ${name}`);
      if (name === "node:http")
        assert.equal(node.importKind, "type", "HTTP transport import must remain type-only");
      imports.push(name);
    }
    if (module !== "document-sanitizer-policy" && typeof node.value === "string")
      assert(!node.value.startsWith("/api/"), `Route decision escaped policy: ${module}`);
  });
  if (module !== "document-sanitizer-transport")
    assert(!/\bfetch\s*\(/.test(text), `Network IO escaped transport: ${module}`);
  assert(
    !/console\.|logger\.|host\.request|registerTool|writeFile/.test(text),
    `Payload persistence/log/RPC boundary violated: ${module}`,
  );
  return imports
    .filter((name) => name.startsWith("./document-sanitizer-"))
    .map((name) => name.slice(2, -3));
}
function acyclic(graph) {
  const visiting = new Set(),
    done = new Set();
  function visit(name) {
    assert(!visiting.has(name), `New sanitizer dependency cycle: ${name}`);
    if (done.has(name)) return;
    visiting.add(name);
    for (const edge of graph[name] ?? []) visit(edge);
    visiting.delete(name);
    done.add(name);
  }
  for (const name of Object.keys(graph)) visit(name);
}
assert.throws(
  () => inspect("document-sanitizer-policy", 'import fs from "node:fs";'),
  /Forbidden dependency/,
);
assert.throws(
  () => inspect("document-sanitizer-policy", 'import("node:fs");'),
  /Forbidden dependency/,
);
assert.throws(
  () => inspect("document-sanitizer-http", 'fetch("http://example.invalid");'),
  /Network IO/,
);
assert.throws(
  () => inspect("document-sanitizer-transport", 'const route="/api/models";'),
  /Route decision/,
);
assert.throws(() => acyclic({ a: ["b"], b: ["a"] }), /cycle/);
const graph = {};
for (const module of Object.keys(allowed))
  graph[module] = inspect(module, fs.readFileSync(`src/gateway/${module}.ts`, "utf8"));
acyclic(graph);
console.log(
  JSON.stringify(
    {
      passed: true,
      graph,
      checks: [
        "static and dynamic import direction",
        "acyclic sanitizer modules",
        "policy-owned routes",
        "network owner",
        "no payload logging/persistence/RPC",
      ],
    },
    null,
    2,
  ),
);
