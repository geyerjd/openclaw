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
for (const [module, imports] of Object.entries(allowed)) {
  const text = fs.readFileSync(`src/gateway/${module}.ts`, "utf8");
  const ast = parser.parse(text, { sourceType: "module", loc: true });
  for (const item of ast.body.filter((n) => n.type === "ImportDeclaration"))
    assert(
      imports.includes(item.source.value),
      `Forbidden dependency ${module}: ${item.source.value}`,
    );
  if (module !== "document-sanitizer-transport")
    assert(!/\bfetch\s*\(/.test(text), `Network IO escaped transport: ${module}`);
  assert(
    !/console\.|logger\.|host\.request|registerTool|writeFile/.test(text),
    `Payload persistence/log/RPC boundary violated: ${module}`,
  );
}
console.log(
  "PASS: sanitizer dependency direction, network owner, and no payload logging/persistence/RPC",
);
