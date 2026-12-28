# Serving-version sanitizer prototype handoff

Status: Partial. Source prototype only. No live activation or restart.

Base: OpenClaw v2026.12.17, db01929db97d6f868691ec17d4c3dd99125ca9da.
Branch: fix/restore-sanitizer-20261228.
Phase owner: pstack figure-it-out B/C. Ponytail mode: full.
Factorylog owner remains parent task_a75e8c8ca7f04d13938af8881393afa6.

## Decision trail

1. Reused the serving-version HTTP auth owner and browser HTTP auth owner.
2. Compared external feature plugin against core restoration. Native UI is supported
   (`docs/plugins/feature-plugins.md`), but `ControlUiHost` exposes request RPC, not
   an authenticated HTTP fetch capability or operator credentials
   (`src/plugin-sdk/control-ui.ts`). Core-issued plugin cookies accept GET/HEAD only
   (`src/gateway/http-auth-plugin-cookie.ts`, readControlUiPluginCookieRequest).
3. A plugin using the existing native read cookie for uploads would be incorrect.
   A plugin-specific upload-token broker would add a new credential lifecycle and
   revocation boundary. Document bytes over feature RPC would add transcript/logging
   and payload-size concerns. Neither was implemented.
4. Chose core-layer HTTP restoration, lazily loaded only for the sanitizer route.
   A future public authenticated binary transport could let this become a feature
   plugin without inventing a private credential bridge.

## Artifact behavior

- Fixed upstream http://127.0.0.1:8765, no configurable target or arbitrary proxy.
- Session and explicit sanitizer endpoint allowlist. No upstream static assets.
- Standard Gateway HTTP credentials. No query credentials. Write scope required
  on every sanitizer endpoint, including result/download reads.
- Same-host Origin on POST and on GET when Origin is supplied. Gateway auth also
  enforces its configured browser origin policy. Existing upstream CSRF validation
  remains authoritative. Headers forwarded upstream are content type, CSRF, and
  numeric loopback Origin only. Gateway credentials/cookies are never forwarded.
- Multipart max 25 MiB plus 64 KiB envelope. Backend still enforces 25 MiB file cap.
  JSON also has this total cap. Very large escaped pasted-text inputs that fit the
  backend's larger JSON allowance are intentionally not covered by this prototype.
- Request-body deadline 30 seconds. Write upstream deadline 15 minutes, reads
  30 seconds. Disconnect/revocation closes the response and aborts transport.
- Session response cap 1 MiB, other responses 64 MiB. Redirects refused. Responses
  carry no-store. Only content type/disposition forwarded. Binary downloads intact.
- Core browser client uses fetchControlUiResource, not host.request or agent tools.
- Unmounted Solid upload/status/download prototype, strict mode only. No model is
  silently chosen. Downloads require complete, Passed, committed, verified receipt.

## Proof

Receipts remain in the retention-marked parent task root:
`/private/tmp/hans-sanitizer-restore.FYGW5s`.

- gateway-tests.log: actual Gateway dispatcher on ephemeral listener, real synthetic
  bearer authentication, ten passing tests. Only upstream HTTP fetch is intercepted.
- gateway-client-tests.log: three passing browser-client construction tests.
- gateway-regression-baseline.log: same adapter tests against original dispatcher,
  nine failures and one pass. Original source was restored after measurement.
- gateway-sustainable-receipt.json and gateway-sustainable.log: static analysis and
  baseline tests pass, CRAP fails because measured function input is absent.
  Later controls are not-run, not waived. This is a failing quality gate.
- Core and UI production type checks pass. Test-type matrix was not run separately.

## Required continuation

Functional acceptance: Partial. Synthetic HTTP boundary passed. Live local model
and rendered authenticated Gateway task path not exercised by this worker.
Sustainable code controls: Partial. CRAP, duplication, differential mutation,
architecture gate, and live QA evidence still required. The large boundary function
has not been certified against the workspace complexity thresholds.
Visual/task usability: Not verified. UI is not registered in navigation.
Accessibility: Not verified. Semantic controls exist but no keyboard/mobile audit.
Design sign-off: Not obtained (Iris). No app-specific DESIGN.md was found.
Independent review: Parent-owned, not performed by builder.

Before activation, integrate the maintained sanitizer screen with the standard
browser auth fetch owner and remove query-token requests. Preserve paste, directory,
review, category/protected-term options and partial-mode behavior. The prototype is
not feature parity. Add scope-denial, valid-looking wrong-CSRF, timeout, disconnect,
revocation and concurrency cases. Obtain real-browser/local-model proof.

## Activation and rollback recipe

This is core code, not an externally reloadable plugin. `openclaw plugins reload`
cannot activate it. Do not try to install the HTTP adapter as a plugin or import
private core into one. Do not copy files into installed bundles.

1. Parent retains this exact reviewed commit and integrates it into the maintained
   source fork, preserving existing custom UI. Do not deploy the old dirty 2026.6.2
   checkout or replace the current custom UI with this upstream source tree.
2. Complete quality/reviewer/UI gates. Use the serving installation's existing staged
   source build/update procedure from docs/install/updating.md and the workspace
   gateway-plugin-upgrade-recovery.md. Build the complete candidate plus UI, not
   an adapter overlay. This worker has not validated the complete release build.
3. Before shared activation, pass the mutation gate and fresh drain/admission checks.
   Record exact prior serving executable/release, commit, config hash and launcher
   rollback target. Preserve installation method. Refusal means defer, not force.
4. Activate only through that staged procedure and perform trial/live proof. A core
   runtime change needs the supported controlled activation/restart, not hot plugin
   reload. This worker provides no authorization to do it.
5. Rollback uses the recorded prior serving release through the same updater/launcher
   recovery procedure. Recheck config hash, service, /sanitizer, active work and local
   sanitizer after rollback. Do not reset shared worktrees or handpatch bundles.

No config, plugin, LaunchAgent, model, Gateway, service or live document mutation
was performed. Network calls were package dependency downloads, not document/model
requests. Source scratch and receipts remain under the parent's marked root for
review. No external publication or push was performed.

OpenBrain recall was attempted but unavailable (connection timeout). No new durable
people/entity or engagement facts were revealed. OpenBrain entity memory: no.
Ontology: no. Task observer: no durable observations requiring a skill change.

## Transport-only continuation supersedes prototype/UI sections above

The parent verified gateway.controlUi.root points to the independent existing
custom Lit build. No full Solid app replacement is appropriate. All unused UI
prototype/client files have been removed after a no-callers search. Current scope,
quality adapters and exact package invocation are in sanitizer/README.md.

pnpm-lock.yaml has an unstaged +25-line package-manager-bootstrap diff adding
@pnpm/exe@12.15.0. It matches the worker's pnpm bootstrap artifacts, not sanitizer
runtime dependencies. It was recreated after the earlier clean-state check by
later pnpm/commit-hook invocations. The prior clean claim was only true at that
check, not the parent's later observation. The diff is preserved, excluded from
this transport commit, and also saved as ../pnpm-lock-bootstrap.diff. No unrelated
lockfile edits were reverted.
