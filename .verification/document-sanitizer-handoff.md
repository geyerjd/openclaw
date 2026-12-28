# Sanitizer core transport handoff

Status: Partial until the final sequential gate and independent review finish.
Phase owner: pstack B/C. Ponytail: full, narrow authenticated transport repair.
Base: db01929db97d6f868691ec17d4c3dd99125ca9da, OpenClaw v2026.12.17.
Stable core checkpoint: d8bec20e7bcf954ed5be5b6c3558dbacb79be9ef.
Branch: fix/restore-sanitizer-20261228. Parent factorylog task remains open.

## Scope and architecture

Core transport only. The existing custom Lit UI is independently served through
`gateway.controlUi.root=/Users/admin/openclaw/dist/control-ui`. Preserve it.
No replacement Solid UI, updater change, live config edit, activation or restart
belongs to this worker. Unused UI prototype/client files were removed after a
repository search found no callers. Parent owns the custom UI source and rebuild.

External feature plugins support native UI, but their native cookies authorize
GET/HEAD only and their public UI host lacks authenticated binary HTTP upload.
No new credential broker, read-cookie upload bypass, private plugin import or
source-document RPC transport was introduced. The core adapter uses the existing
Gateway HTTP auth and browser origin owners.

Policy owns canonical paths, allowed endpoints, methods, Origin and body headers.
Transport owns the fixed numeric loopback endpoint, bounded IO and deadlines.
The entry point requires write scope for all sanitizer routes. The shared
HTTP dispatcher delegates the path decision without adding branching to its
existing request-owner function. No document payload is logged or persisted by
these modules or sent through agent tools, transcripts, RPC or cloud inference.

## Verified checkpoint

The current sequential gate passed formatter, lint, core production types,
39 actual Gateway HTTP dispatcher tests, measured CRAP over 25 new functions
(maximum complexity 6, changed CRAP <=6 and hard cap <=8), and changed-scope
jscpd (3 modules, 308 lines, zero clones). No thresholds were weakened.

Tests use synthetic content and credentials. Only fixed-upstream fetch is
substituted. Gateway authentication is real, including paired-device read/write
scope admission and fresh revoked-token rejection. Cases also cover valid-looking
wrong CSRF backend refusal, canonical route/method matrices, same-host Origin,
request-body/upstream deadlines, disconnect abortion, concurrency isolation,
multipart framing, upload/response limits and binary output/header filtering.
This does not promise a new in-flight device-token revocation policy beyond the
existing Gateway owner's admitted-request semantics.

The initial dispatcher regression failed against original source and passed with
the adapter. Raw proof remains under the parent's retention-marked task root.
Current gate receipt/log: ../sanitizer-final-gate.json and ../sanitizer-final-gate.log.
Raw coverage: ../sanitizer-coverage. Clone report: ../sanitizer-duplication.
Mutation is currently running against the full current three-module scope in one
forked worker. Its baseline is green. Architecture and protocol QA run afterward.
Do not run a full package build concurrently with this expensive control.

## Remaining proof and limits

The parent can use the stable commit for its separate-state loopback source trial,
with no channels/plugins and its staged custom UI root. Live browser/local-model
acceptance, Iris sign-off and independent review remain parent-owned.
Full release/package build has not run. Exact documented tarball invocation and
activation recipe are in sanitizer/README.md. No source overlay or installed-bundle
patch is supported. Core activation cannot use plugin reload.

Multipart envelope limit is 25 MiB plus 64 KiB, with the backend retaining its
25 MiB file limit. JSON currently has the same transport cap, which is narrower
than the backend's largest escaped-text allowance. Other response bodies are
capped at 64 MiB, session HTML at 1 MiB. Request-body deadline is 30 seconds,
write upstream deadline 15 minutes, read upstream deadline 30 seconds. These
fail closed with bounded generic transport errors; no automatic upload retry.

## Lockfile and hygiene

pnpm-lock.yaml has an unstaged +25-line @pnpm/exe@12.15.0 package-manager bootstrap
diff. It matches the worker's pnpm bootstrap artifacts, not sanitizer dependencies.
Later pnpm/commit-hook invocations recreated it after the earlier clean check.
The prior clean claim was true only at that check, not the parent's observation.
The diff is preserved, excluded from transport commits, and saved separately as
../pnpm-lock-bootstrap.diff. No unrelated lockfile change was reverted.

Source, external analyzer dependencies and recovery proof remain under the parent's
retention-marked task root for review. No public push or external contact occurred.
OpenBrain recall was attempted but unavailable. OpenBrain entity memory: no.
Ontology: no, this bounded repair changed no durable engagement facts.

## Final worker checkpoint supersedes earlier running-control status

Production checkpoint: 0f6170b0f6f6154722b999a978088800b009846c. The later production
change blocks IO when the response was already closed before listener attachment.
That regression failed twice before the change and passed afterward. Parent must
review the small production delta since d8bec20; no UI/backend/live files changed.

Functional transport proof: 104 passing tests (39 real authenticated dispatcher,
65 owner cases), core production types and focused test types pass. Measured CRAP
and changed-scope duplication pass. The AST import/dynamic-import/cycle/route-owner
checker passes. Deterministic HTTP protocol QA passes separately.

Final native module mutation: 317 Killed, two Survived, zero NoCoverage, zero Timeout.
Dispatcher differential: two Killed, zero other outcomes. Strict mutation verdict
remains FAIL, not percentage PASS. EQUIVALENCE-REVIEW.md records the two unapproved
rejected-auth guard candidates for the parent's independent reviewer. No exception
is approved, no native result is edited and no meaningful mutant is silently excluded.

All expensive worker controls have ended. Parent may use the package-build or UI
mutation slot. Exact supported tarball command is in sanitizer/README.md. Build for
review is not live-activation approval. Actual end-to-end input-integrity acceptance
is parent-owned and currently depends on its Python multipart framing fix; model
execution alone does not satisfy that acceptance. The worker did not alter that
backend, its hash assertion, or runtime/service configuration.

Task observer observation: calibrate the actual native mutation runner on a known
non-equivalent site before a costly full scan. Keep native manifests and use a
supported runner rather than accepting null-hit-limit or misattributed results.
This procedure is recorded project-locally; any global skill patch is parent-owned.
