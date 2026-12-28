# Independent decision required, not an approved exception

The final native command-runner report has 319 sites: 317 Killed, two Survived,
zero NoCoverage and zero Timeout. The separate dispatcher report has two Killed.
Both raw reports remain unchanged. The strict validator still FAILS.

Candidates are native IDs 13 and 14 in document-sanitizer-http.ts, lines 27–29:
changing `if (!auth)` to false or removing its `return` block. Exact native rows,
source locations, replacements and report digest are in evidence/equivalence-candidates.json.
No exclusion directive, percentage waiver or approved exception has been added.

## Candidate equivalence under the pinned serving caller contract

- A successful non-null auth grant takes the same path in original and mutants.
- The serving dispatcher does not set replyOnFailure=false. Its standard auth owner
  sends/finishes the rejection or closes the response before returning null.
- The original guard returns after that completed rejection.
- The mutants then access null.operatorScopes. The wrapper catches that error, and
  failure() returns without writing because the response is already ended/closed.
- No upstream request or additional response write occurs. The handler's matched
  result remains true. Real rejected-auth cases and a faithful completed-rejection
  owner test are present. No mock returns null while leaving the response open.

This is an equivalence candidate, not self-certified proof sufficient for PASS.
A hypothetical auth owner returning null without replying would invalidate this
argument. A new caller enabling replyOnFailure=false would also invalidate it.
Independent review must inspect the pinned owner and actual caller, then either
confirm a non-mutatable equivalent site or provide a valid counterexample to test.
Do not delete the readable null guard merely to game mutation output.

## Prior tool failure is separate

The original Vitest API/per-test run was preserved with raw 205 Killed, 73 Survived,
14 NoCoverage and 30 Timeout. A known csrfToken-removal mutation was incorrectly
mapped away from its exact assertion, and its API replay reported hit limit 1/null.
The supported native command runner genuinely killed that same site. Subsequent
full retries used that calibrated runner, not edited native results or patched tools.

## Resolution, 2026-12-28

No exception was needed or approved. Independent review found a valid typed-API
case: the real auth owner supports replyOnFailure=false and returns null without
ending the response. A separate real-owner regression now proves that contract.
The fast owner suite exercises the same faithful silent-rejection contract.
The full native command-runner sweep was rerun, not hand-normalized or merged:
319 Killed, zero Survived/NoCoverage/Timeout/errors. Exact source checks pass.
Raw prior reports remain under the retention-marked task root, including
sanitizer-command-before-auth-regression-native.json.
The readable null guard remains unchanged.
