# Document Sanitizer verification contract

Ponytail mode: full. Reason: settled sanitizer transport behavior, narrow authenticated integration.

Feature path: same-origin Gateway HTTP -> fixed numeric loopback sanitizer -> local model.
No document bytes may enter session actions, agent tools, transcripts, or cloud inference.

Executable boundary checks:

- `pnpm exec vitest run src/gateway/document-sanitizer-http.test.ts --config test/vitest/vitest.gateway.config.ts`
- `pnpm exec vitest run ui/src/app/document-sanitizer-client.test.ts --config test/vitest/vitest.ui.config.ts`

The first suite starts the actual Gateway HTTP dispatcher on an ephemeral loopback
listener with synthetic token authentication. Only fetches to fixed port 8765 are
intercepted with synthetic upstream responses. It does not modify or exercise the
principal's live sanitizer or Gateway. Authentication is not mocked.

The second suite tests browser-client HTTP request construction with a mocked
browser fetch owner. It is not rendered-browser acceptance.

Required parent verification before activation/completion:

1. Independent review of source, evidence, read-only scope denial, CSRF failure,
   disconnect/revocation, deadline, framing, concurrency and response-size cases.
2. Complete sustainable-code controls. The required receipt currently fails at
   missing measured per-function complexity/coverage. No quality PASS is claimed.
3. Integrate the component with the maintained native screen and browser auth owner.
   Preserve existing paste/directory/review/options behavior. Current strict upload
   prototype is not feature parity and is deliberately not registered in navigation.
4. Build and run an isolated candidate. Use synthetic documents, exact approved
   model, strict mode, output download/reopen/hash and receipt readback. Test desktop
   and mobile, expiry/recovery and all existing sanitizer flows.
5. Obtain Iris sign-off. Read/obtain the app DESIGN.md before final UI work.
6. Stage activation/rollback through serving-installation update procedure and
   mutation/drain gates. Do not handpatch installed bundles or replace unrelated
   custom UI with an upstream build.
