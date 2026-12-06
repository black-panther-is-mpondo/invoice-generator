# Testing and performance strategy

Use small fixtures that expose specific financial risks. Prefer assertions on amounts, document bytes, transitions and visible results. Use fictional business, customer, bank and document data throughout tests and benchmarks.

| Surface | Planned coverage |
| --- | --- |
| Domain with Vitest | Exact decimal string parsing, supported currency scales, 0/2/3/4 minor units, excess precision, rounding boundaries, large values, line rounding before subtotal, fixed/percentage limits, zero invoices, two strictly positive stages, and correct final-balance arithmetic. |
| Validation and numbering | Malformed or unknown fields, invalid dates, currencies, snapshots and graph links. Unicode folding, separators and reserved-name cases, empty and long names, annual rollover, configured floors, padding beyond 999, uniqueness and no reuse after void or restore. |
| Business defaults and recurring obligations | New businesses start with ZAR and two-calendar-day terms for ordinary and staged invoices. Verify settings changes affect applicable new documents and recurring invoices still inherit their period due dates. Cover Jan 31 → Feb 28/29 → Mar 31, leap-day annual anchors, quarterly year rollover, weekly daylight-saving transitions, time-zone boundaries, fixed-day and end-of-period rules, inclusive arrangement end, missed periods, pause/resume, future price boundaries, early/late and multi-period allocations. Repeated reconciliation produces one row per eligible period. |
| Recurring charge validation | For both initial prices and future-effective price changes, reject zero, negative and positive charges that round to zero. Accept the first charge that rounds to one minor unit. With ZAR, `0.004` is rejected and `0.005` is saved as `0.01`. Verify the boundary in a currency with a different scale. |
| Adapter integration | Atomic failure when writing any step of reservation, payment, reversal, finalisation or restore. Retry a committed operation after a simulated lost response. Compete in two independent connections for a number, stage invoice, period, one receipt and one payment target. Exercise stale revisions, blocked upgrades, aborted transactions and quota faults. |
| Lifecycle and document recovery | Invoice issuance never pays an obligation. Confirm exact settlement explicitly. Block duplicate allocations, receipt creation before confirmation and final invoice before full deposit. Render failure and failed persistence both preserve the number and prior payment on retry. Verify reversal, cancellation, pending/void races and history byte digests after editing profiles, logos or terms. |
| Backup and migration | Round-trip every entity, array, reference and Blob. Reject corrupt hashes, invalid states, broken relationships, foreign business assignments, conflicting numbers and unsupported versions. Upgrade prior fixtures transactionally. Validate empty and populated restore, quota failure, older export with newer high-water evidence, and unavailable historical PDFs. |
| PDF structure and appearance | Verify A4 geometry, embedded faces, selected text and logical reading order, totals and locale/currency, page transitions, bounding boxes and no clipped or duplicated text. Render repeatable fictional visual fixtures with pinned browser and rendering settings. Review results against [PDF acceptance criteria](pdf-specification.md). |
| UI with Testing Library | Query controls by visible roles and names. Exercise inline validation and focus, unsaved mobile preview transitions, filter state, date and amount feedback, error recovery, and explicit issue, cancel, reversal and confirmation actions. |
| Browser and end-to-end with Playwright | Cover draft → invoice → original PDF → manual payment → receipt → re-download after reload. Exercise **Confirm payment & generate receipt** with a forced PDF failure after payment commits. Verify the payment is visible, and retry the receipt after reload without a second payment or a new receipt identifier. Cover standalone receipts, deposit → final settlement, recurring reconciliation and multi-period receipts, reporting across currencies, duplicate/cancel/reverse, and backup → clean browser → restore. Test supported browser engines, two tabs, narrow and wide layouts, light and dark, keyboard navigation, reduced motion and automated accessibility checks. Perform manual screen reader and zoom checks. |

Record reference commands, environment, result and skips in each implementation report. Keep generated test PDFs, screenshots and reports out of Git. Authorised GitHub Actions verification on implementation branches runs the full check/build once, Chromium and IndexedDB workflows, and Firefox/WebKit against that same build. The isolated benchmark runs on explicit [benchmark] commit markers or a manual benchmark-enabled dispatch when available. Hosted runs are not deployments. Use fictional records and short-lived test artifacts only.

## Development commands

| Command | Intended responsibility |
| --- | --- |
| `npm run dev` | Serve the app for local review and manual verification. |
| `npm run check` | Run formatting checks, lint, strict type checks, unit/integration tests and a production build. |
| `npm run test:e2e` | Run the Playwright browser suite against a local app or production preview. |

Implementation 07 uses the production Chromium suite for ordinary drafts, filtering, mobile preview, reload, cross-tab edits and the disabled issuance action. The isolated ledger browser suite exercises the real reservation, renderer failure, storage rollback, retry and original recovery with an injected fictional renderer. The production site excludes that harness. [Local commands and screenshot locations](../README.md#local-development)

## Engineering targets and measurement

| Metric | Target | Future evidence |
| --- | --- | --- |
| Largest Contentful Paint | ≤ 2.5 seconds | Measure cold navigation for Overview and Invoice Editor under the documented mobile profile. Track p75 per route and profile. |
| Interaction to Next Paint | ≤ 200 milliseconds | Measure p75 from scripted and manual interaction samples, including opening lists, filtering, editing lines and switching preview. Use real browser interaction timings rather than equating Lighthouse blocking time with INP. |
| Cumulative Layout Shift | ≤ 0.1 | Measure p75 while loading, switching views and resizing previews after fonts and content become ready. |
| Lighthouse performance | ≥ 95 | Capture median score across at least five clean runs against a built app. |
| Lighthouse accessibility | ≥ 95 | Capture score per representative route, with manual keyboard, zoom and screen reader review in addition. |
| Ordinary one-page PDF | < 1 second | Use the p95 of 20 warm renders of a two-line fictional A4 invoice with embedded fonts and a sample raster logo. Record cold-first generation and storage commit separately. |

Start with a Windows 11 reference laptop with four logical CPU cores and 8 GB RAM, plugged in, using a pinned Chromium and Lighthouse version. Record exact CPU, OS, software versions and power settings before the first run. Use a 1366 × 768 desktop viewport and a 390 × 844 mobile viewport with Lighthouse simulated mobile CPU/network throttling. Record the throttling profile and cache state. Seed a small review ledger and a representative larger one, proposed at 1,000 invoices, 250 customers and 120 recurring periods, with fixed fictional data and dates. Measure Lighthouse with no extensions and a clean browser profile. Collect local traces only. Web Vitals measure real experiences in production, so lab results remain lab evidence. [Web Vitals measurement guidance](https://web.dev/articles/vitals)

Use results to guide work. Lazy-load the PDF engine, read metadata before binary bytes, paginate indexed lists and debounce live previews where measurements justify it. Keep performance targets distinct from measured results until the QA milestone.
