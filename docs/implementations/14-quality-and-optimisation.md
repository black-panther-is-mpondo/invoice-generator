# Implementation 14 — Quality assurance and optimisation

Base: f23e8fb25dcdf1c9a99a67a31774b4c531e41ba0. Read AGENTS.md, docs/testing-strategy.md and docs/pdf-specification.md. This milestone measures and hardens the existing product; no feature expansion, financial shortcuts, new runtime dependencies or production test hooks.

ChatGPT supplied opt-in browser matrix and isolated QA tooling. Verify/fix tooling first, then obtain baseline evidence on the user's Windows machine. Reuse existing tests; run formatting, lint, types, Vitest and production build once with npm run check, then playwright test (no redundant rebuild), npm run test:ledger:browser, npm run test:e2e:matrix and npm run test:performance. Install pinned Playwright Firefox/WebKit if available (npx playwright install firefox webkit). Report unavailable engines explicitly; do not declare Safari certified by WebKit alone. Use one worker for performance and additional engines. Keep all generated evidence in ignored test-results/output.

Performance: see docs/qa-measurement.md. Measure small and representative ledger (1,000 invoices including one draft, 250 customers, 120 recurring periods), desktop/mobile cold navigation and scripted interactions, exact report and list behaviour, bundle/resource inventory, warm p95 of 20 real two-line PDF renders with raster logo, cold import/render and commit separately. Record Lighthouse 5-run median performance and per-route accessibility via pinned local CLI and isolated full Chrome. Record OS/CPU/RAM/power mode, versions, throttling and cache state. Lab event timing is not production INP. Missing or insufficient measurements remain unverified.

Review keyboard, focus, zoom, reduced motion, light/dark, 320px and desktop; use automated Lighthouse accessibility plus manual checks, including a screen reader if available. Verify private origin-only requests, no real customer information or generated documents committed, no active-content embedding, no regressions to exact amounts, numbering or restoration. Review actual fictional invoices/receipts and long pagination against existing numerical PDF specification. Note any manual visual checks that need the user.

Optimise only a measured bottleneck (e.g. cold chunk imports, repeated report reads, PDF font work). Preserve domain/transaction semantics. Record before/after with same profile and fixture; rerun targeted tests and final check if production code changed. If target missed, document measured value, cause if known and release blocker/explicit exception; do not invent results or chase arbitrary coverage. Keep concise tracked QA evidence summary in docs/implementations/14-qa-results.md, with environment, commands, passes/failures/skips and actual metric values. Detailed reports stay local. No hosted checks or deployment.

The following milestone is Implementation 14A (UI/UX refactoring), before 15. Establish the QA baseline here; do not perform the broader redesign on 14. The subsequent milestone must verify the final UI against this baseline and obtain visual acceptance. See [14A specification](14a-ui-ux-refactoring.md).

Commit/push only implementation/14-quality-and-optimisation. Do not merge or deploy. User visual acceptance before merge. Medium reasoning.

## Hosted corrective pass

The owner approved replacing mandatory Codex handoffs with ChatGPT-led development and GitHub Actions verification. Preserve the Windows QA evidence. Establish a separate hosted baseline before changing measured bottlenecks; compare equivalent hosted samples, retain original acceptance targets and investigate WebKit on its native Linux runner. Hosted success is not Safari certification or visual acceptance. Do not merge or deploy without approval.
