# Implementation 08 — lean integration and review

This handoff supersedes the exhaustive research/reporting procedure in the original 08 specification. The approved financial rules and PDF reference still apply. Do not restart the milestone.

## Already supplied on this branch

- Measured A4 invoice and receipt composition, preview view-model conversion, exact currency/date formatting reuse, logo containment, multi-page flow and layout tests in `src/infrastructure/pdf/`.
- An injectable jsPDF adapter, with same-origin font-loader boundary, glyph checking, logo raster conversion and Blob generation. No dependency or font files have been added yet.
- Vite watcher exclusions.

These are authored code, not locally verified release artifacts. The ChatGPT environment had no npm/network access for installation. Review and correct the implementation rather than rewriting it. Use jsPDF custom drawing; do not run a comparative library spike unless a demonstrated blocker requires another renderer. Obtain the four genuine static Source Sans 3 TTF faces (Regular, Semibold, Bold, Black) from Adobe's pinned 3.052R release or equivalent verified official source, with OFL attribution. Keep fonts lazy and same-origin. Install/pin a stable audited jsPDF version and update the lockfile. Supply a constructor configured for A4 portrait, points, compression and used fonts only to the provided adapter. Check glyph API compatibility, word spacing/extraction and all measurements in actual PDFs.

## Remaining work

1. Preserve any interrupted local work; fast-forward to this branch or reconcile explicitly without deleting changes. Read AGENTS.md, docs/pdf-specification.md, the numerical JSON and this handoff. Review the supplied code/tests and fix real defects, especially page/row clearance, short reference banking/terms geometry, font metrics, exact Unicode extraction and receipt fields. Check the actual original PDFs privately if supplied in your local environment; never commit them.
2. Wire actual draft PDF preview (read-only, clearly provisional, stale-result protection, revocable URLs) and the real renderer into the existing invoiceIssuance use case over the same managed ledger. Enable Issue only after explicit current review and successful rendering preflight. Keep existing HTML accessible summary, real original downloads, pending retry/recovery and safe void. No payment or receipt-management UI yet. No fake renderer in production.
3. Run targeted layout/renderer tests, real Chromium issue/reload/download/retry, and npm run check once after fixes. Generate a normal invoice, ordinary/deposit receipt, recurring and multipage examples with fictional data. Inspect actual PDFs for embedded fonts, selectable accurate values and page clearance. Report only actual failures, results and visual review paths. Full stress benchmarking, coverage campaigns and broad browser matrix are deferred to Implementation 14 unless an actual defect requires them.

Do not change main, the numerical reference, existing financial rules, the archive or unrelated screens. No hosted checks or deployment. Commit and push the existing branch only. User visual approval still precedes merge. Use medium reasoning and a concise report.
