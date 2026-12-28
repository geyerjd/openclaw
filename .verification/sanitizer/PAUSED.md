# Partial handoff, paused for parent backend mutation

Production checkpoint: 0f6170b0f6f6154722b999a978088800b009846c.
Branch: fix/restore-sanitizer-20261228. No live activation or backend/UI mutation.
Phase: pstack B/C. Ponytail: full.

All current expensive worker runs have finished. Their native reports, logs,
configuration snapshots and sandboxes remain under the parent's retention-marked
root. The analyzer slot is FREE. Do not start another full core control or package
build until the parent resumes this kept task after backend Mutmut.

## Tangible proof

- 104 tests pass: 39 actual authenticated Gateway dispatcher cases and 65 owner cases.
- Core production types and the focused test-type project pass.
- Formatter/lint pass. Measured CRAP: 27 changed functions, maximum complexity 6,
  all changed CRAP <=6 and all hard caps <=8.
- Changed-scope jscpd: zero clones. AST static/dynamic dependency direction,
  acyclicity, policy-owned route decisions and network/logging boundaries pass.
- Deterministic protocol QA: 16 cases pass, 88 unrelated cases skipped by the
  explicit QA name filter. The complete 104-case baseline is separate and green.
- Closed-response regression: two cases failed before the added guard and pass
  afterward. No upstream submission occurs after response destruction/completion.
- Multipart byte-preservation assertion remains strict. No transport workaround
  was added for the parent-owned Python multipart CRLF defect.

## Native mutation, strict verdict remains FAIL

Current core modules: 319 native sites, 317 Killed, two Survived, zero NoCoverage,
zero Timeout. Dispatcher changed-line supplement: two Killed, zero other outcomes.
Combined changed scope: 321 sites, 319 Killed, two Survived. This is not PASS.

Current native reports, unchanged:

- ../sanitizer-command.final-native.json
- ../sanitizer-dispatch.final-native.json

The only unresolved sites are native IDs 13 and 14 in
src/gateway/document-sanitizer-http.ts, lines 27–29. They change the null-auth guard
condition to false or remove its return block. EQUIVALENCE-REVIEW.md and
evidence/equivalence-candidates.json contain the unapproved candidate rationale.
No exception is approved. The strict validator still rejects these outcomes.
Parent owns fresh independent review of the production delta and the candidates.

Historical native evidence is also preserved: the first API-runner report has
322 sites (205 Killed, 73 Survived, 14 NoCoverage, 30 Timeout). Its runner mapping
and hit-limit defect were calibrated on a known non-equivalent csrfToken-removal
site. The supported command runner genuinely killed that site without patching
any dependency. Historical reports were never rewritten into current outcomes.

## Resume boundary

After parent backend mutation, either obtain the independent equivalence decision
or provide a valid counterexample for those two sites, then continue the zero
contract without weakening it. Do not label the lane complete while unresolved.
The parent's actual input-integrity acceptance remains separate from transport
proof and must stay red until its backend fix is activated and verified.

Exact supported tarball build command is in README.md and docs/cli/update.md
#build-a-local-update-tarball. It was not run by this worker. The independent custom
Lit UI root remains parent-owned and unchanged.

## Repository state

All intended source/tests/quality docs are committed. The sole remaining unstaged
change is the verified +25-line pnpm-lock.yaml package-manager bootstrap metadata.
Its provenance and saved diff are documented in the handoff. It is preserved,
not mixed into source commits or represented as an unrelated clean tree.
