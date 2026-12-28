# Document Sanitizer core transport

Scope: authenticated HTTP transport only. The independently served custom UI root
`/Users/admin/openclaw/dist/control-ui` is parent-owned and must remain unchanged.
No UI route, framework migration, updater change, or live activation belongs here.

Run: `pnpm exec vitest run --config .verification/sanitizer/vitest.config.ts`.
This starts the real Gateway HTTP dispatcher with synthetic credentials on an
ephemeral listener. Only the fixed upstream fetch is substituted. The suite covers
paired-device read/write scopes and fresh revocation, wrong-valid-CSRF backend
refusals, origins, methods, canonical paths, multipart, byte limits, binary output,
request/upstream deadlines, disconnects, and concurrent body/response isolation.

No documents travel over agent tools, feature RPC, logs, or cloud inference.
Authentication and revocation admission use the existing Gateway owner. In-flight
work retains the existing Gateway admission semantics, not a new plugin token.

Quality commands and outcomes live in `.verification/sanitizer/README.md` and the
parent retention-marked task root. Independent review and live custom-UI proof
remain parent-owned. A source transport PASS is not a whole-feature UI PASS.
