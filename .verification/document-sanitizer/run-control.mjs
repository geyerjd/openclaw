import { spawnSync } from "node:child_process";
import path from "node:path";
const root = process.cwd();
const core = path.resolve(process.env.OPENCLAW_GATEWAY_SOURCE_ROOT || "../gateway-source");
const tools = path.resolve(process.env.SANITIZER_QUALITY_TOOLS || "../quality-tools");
const proof = path.resolve(process.env.SANITIZER_PROOF_ROOT || "..");
const view = "ui/src/ui/views/document-sanitizer";
const files = [
  `${view}.ts`,
  `${view}-transport.ts`,
  `${view}.test.ts`,
  `${view}-transport.test.ts`,
];
const controls = path.resolve(".verification/document-sanitizer");
function run(command, args = [], cwd = root, allowedStatuses = [0]) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", env: process.env });
  if (result.error) {
    throw result.error;
  }
  if (!allowedStatuses.includes(result.status)) {
    process.exit(result.status || 1);
  }
}
const vitest = path.resolve("node_modules/vitest/vitest.mjs");
const unit = [
  "run",
  "src/ui/views/document-sanitizer.test.ts",
  "src/ui/views/document-sanitizer-transport.test.ts",
  "src/ui/navigation.test.ts",
  "src/ui/navigation-groups.test.ts",
  "--config",
  "vitest.config.ts",
  "--project",
  "unit",
];
switch (process.argv[2]) {
  case "static-analysis":
    run(process.execPath, ["--test", path.join(controls, "mutation-verdict.test.mjs")]);
    run(path.join(core, "node_modules/.bin/oxfmt"), [
      "--check",
      "ui/src/styles/base.css",
      ...files,
    ]);
    run(path.join(core, "node_modules/.bin/oxlint"), ["--tsconfig", "tsconfig.json", ...files]);
    run(
      process.execPath,
      [
        "scripts/run-tsgo.mjs",
        "--ignoreConfig",
        "--noEmit",
        "--target",
        "ES2023",
        "--module",
        "ESNext",
        "--moduleResolution",
        "bundler",
        "--allowImportingTsExtensions",
        "--skipLibCheck",
        "--lib",
        "ES2023,DOM,DOM.Iterable",
        "--types",
        "node",
        "--typeRoots",
        path.join(core, "node_modules/@types"),
        path.resolve(files[0]),
        path.resolve(files[1]),
      ],
      core,
    );
    break;
  case "baseline-tests":
    run(
      process.execPath,
      [
        vitest,
        ...unit,
        "--coverage",
        "--coverage.provider=v8",
        "--coverage.include=src/ui/views/document-sanitizer{,-transport}.ts",
        "--coverage.reporter=json",
        `--coverage.reportsDirectory=${path.join(proof, "custom-ui-coverage")}`,
      ],
      path.join(root, "ui"),
    );
    break;
  case "crap":
    run(process.execPath, [path.join(controls, "measure-ui.mjs")]);
    run("python3", [
      "/Users/admin/.openclaw/workspace-hans/skills/dev/sustainable-code-controls/scripts/sustainable_code_gate.py",
      "crap",
      "--input",
      path.join(controls, "evidence/crap-functions.json"),
    ]);
    break;
  case "duplication":
    run(path.join(core, "node_modules/.bin/jscpd"), [
      files[0],
      files[1],
      "--reporters",
      "json",
      "--output",
      path.join(proof, "custom-ui-duplication"),
      "--threshold",
      "0",
    ]);
    break;
  case "mutation": {
    run(process.execPath, [path.join(controls, "mutation-scope.mjs")]);
    const mutationStartedAt = Date.now();
    run(
      path.join(tools, "node_modules/.bin/stryker"),
      ["run", path.join(controls, "stryker-command.config.mjs")],
      root,
      [0, 1],
    );
    run(process.execPath, [
      path.join(controls, "check-mutations.mjs"),
      path.join(proof, "custom-ui-mutation-command-native.json"),
      String(mutationStartedAt),
    ]);
    break;
  }
  case "architecture":
    run(process.execPath, [path.join(controls, "architecture.mjs")]);
    break;
  case "acceptance":
    run(process.execPath, [vitest, ...unit], path.join(root, "ui"));
    break;
  case "qa":
    run("python3", ["-B", path.join(controls, "verify-http-trial.py"), "--proof-root", proof]);
    break;
  default:
    throw new Error("Unknown required UI control");
}
