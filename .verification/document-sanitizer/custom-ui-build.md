# Preserved custom Gateway Control UI

This branch snapshots the existing explicitly configured custom Control UI, based
on 3060ebf052, plus the sanitizer repair. It is not an older Gateway core deployment.
The serving core is 2026.12.17. Preserve all existing custom navigation, translations,
and sidebar layout. Do not deploy core code from this checkout.

Build only outside watched workspaces. Dependencies are independent of the old
checkout's missing dependency tree. Copy ui-deps.package.json to package.json and
ui-deps.pnpm-lock.yaml to pnpm-lock.yaml in a sibling dependency directory. Install
with pnpm --frozen-lockfile --ignore-scripts, then link node_modules to that
sibling node_modules. Add @openclaw/media-core and @openclaw/normalization-core
symlinks to this source tree's packages. The Vite source aliases own the other
workspace imports. Do not replace workspace source imports with registry packages.

From ui/: node ../node_modules/vite/bin/vite.js build. Output: dist/control-ui.
Run exact unit proofs with node ../node_modules/vitest/vitest.mjs run
src/ui/views/document-sanitizer.test.ts
src/ui/views/document-sanitizer-transport.test.ts
src/ui/navigation.test.ts src/ui/navigation-groups.test.ts
--config vitest.config.ts --project unit.

The root package-manager wrapper tries to reconcile the entire legacy workspace.
It is not needed for this isolated UI-only build. Never build into the currently
served dist/control-ui. Use the supported configuration path to select a reviewed
immutable UI release and preserve the exact prior root for rollback.

Expected behavior: paste/file/directory, categories and protected terms, strict,
partial and review modes, preserved review decisions after failure, exact local
model proof, two authenticated artifact downloads after committed receipts.
Bearer credentials never enter query strings. Returned document-derived values
are displayed as text, not interpreted markup. Review output, complete anonymization
is not guaranteed and authorization remains NOT_ASSESSED.

Current proof: 48 tests pass, Vite build passes. New regressions fail on original
source. Real authenticated Gateway browser acceptance, sustainable-code controls,
accessibility and Iris signoff are still required before activation or completion.

## Current restoration checkpoint

The focused UI/navigation suite now passes 53 tests. Changed UI functions pass
measured CRAP over 86 functions, zero-clone jscpd, typed/static checks and the AST
import/transport boundary. The Vite UI build passes. Mutation is prepared with
native differential scope and a zero-survivor/no-coverage/timeout validator, but
has not run while the core mutation lane owns the analyzer slot.

The strict real-Gateway local-AI test passed model/receipt/download checks, but a
stronger raw input-hash assertion exposed an existing Python multipart bug: the
final field included framing CRLF. Do not remove that assertion or call the
end-to-end integrity gate green. The separately maintained backend parser fix
must be installed/reloaded and the strict HTTP verifier rerun. Its live service
has not yet changed. The earlier 23-file minimal-fix wheel is provisional, not
the current 24-file parser-refactor candidate.

Browser/Iris review remains pending permission to recreate the missing Hans task
space. Never switch to the user's space or another browser as a workaround.
Actual principal-origin Scrubbit Telegram round trip remains pending as well.
