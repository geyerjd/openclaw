# Reproducing sanitizer controls

Comparison base: db01929db97d6f868691ec17d4c3dd99125ca9da.
Production scopes: document-sanitizer-http.ts, document-sanitizer-policy.ts,
document-sanitizer-transport.ts and their dispatcher admission call.

The worker installed analyzer dependencies outside the checkout, under the
retention-marked parent root's quality-tools directory:

```
npm install --prefix ../quality-tools --no-save --ignore-scripts \
  eslint@10.17.0 @typescript-eslint/parser@8.78.0 \
  @stryker-mutator/core@10.3.0 @stryker-mutator/vitest-runner@10.3.0
```

Run expensive analyzers sequentially. Measurements are not inferred from test counts.

```
pnpm exec vitest run --config .verification/sanitizer/vitest.config.ts
node .verification/sanitizer/measure.mjs
python3 /Users/admin/.openclaw/workspace-hans/skills/dev/sustainable-code-controls/scripts/sustainable_code_gate.py \
  crap --input .verification/sanitizer/evidence/crap-functions.json
pnpm exec jscpd src/gateway/document-sanitizer-http.ts \
  src/gateway/document-sanitizer-policy.ts src/gateway/document-sanitizer-transport.ts \
  --reporters json --output ../sanitizer-duplication --threshold 0
STRYKER_MUTATOR_ACTIVE=true ../quality-tools/node_modules/.bin/stryker \
  run .verification/sanitizer/stryker.config.mjs
node .verification/sanitizer/architecture.mjs
```

CRAP uses ESLint cyclomatic complexity plus per-function executable statement
coverage from Vitest V8/Istanbul. The adapter retains raw coverage in
../sanitizer-coverage and normalized measurements under evidence/. Workspace
changed-function threshold 6 and hard cap 8 are unchanged.

Mutation uses Stryker's real TypeScript instrumentation and Vitest per-test
analysis, one forked worker. Agent-only socket directories are excluded from its
sandbox, not source mutants or test cases. The break threshold is 80. Surviving,
uncovered, compile-error, timeout and killed mutants must be reported distinctly.

Architecture checks parse import declarations against explicit module dependency
allowlists and check that network IO stays in transport, without payload logging,
persistence or agent RPC. The public HTTP acceptance suite covers runtime behavior.

No new frontend remains: unused Solid/client prototype files were removed after a
repository search found no callers. Parent owns the existing independent Lit UI.

## Local update tarball, parent-only build/activation

Exact documented build invocation, run from this checkout after source review:

```
pnpm install --frozen-lockfile
node scripts/package-openclaw-for-docker.mjs --allow-unreleased-changelog \
  --output-dir /private/tmp/hans-sanitizer-restore.FYGW5s/gateway-package \
  --output-name openclaw.tgz
```

Source: docs/cli/update.md#build-a-local-update-tarball. The helper builds OpenClaw
and bundles @openclaw/ai. Plain npm pack is not supported for workspace dependencies.
Do not run the expensive package build alongside quality controls.

Only after the parent's independent review, custom-UI rebuild, mutation gate and
fresh admission/drain checks, the installed CLI can consume that exact artifact:

```
cd /private/tmp/hans-sanitizer-restore.FYGW5s/gateway-package
openclaw update --tag ./openclaw.tgz
```

These are a recipe, not execution receipts. The worker did not run them. Preserve
gateway.controlUi.root and unrelated custom surfaces. Record the prior serving
release and launcher rollback target before activation. Follow the existing
recovery runbook for any refusal or rollback, never force it or patch bundles.
