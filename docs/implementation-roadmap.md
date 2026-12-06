# Implementation roadmap

Each implementation starts from verified main on a dedicated numbered branch. Dependencies below are milestone numbers. Local verification precedes any authorised hosted runs or release work.

| No. | Implementation | Depends on | Objective and acceptance |
| --- | --- | --- | --- |
| 01 | Repository audit and design documentation | Verified repository and Python archive | Audit archived source and tests at pinned commits, establish scope and specifications, preserve the numerical reference, verify doc links and privacy, and publish a clean implementation branch. |
| 02 | Application foundation | 01 | Select supported dependency versions, initialise strict React/TypeScript/Vite and npm tooling, and prove a production build and local `npm run dev` / `npm run check` pass. Add hosted verification only with authorisation. |
| 03 | Design system and application shell | 02 | Implement the six navigation sections and shared tokens, light/dark/system themes and collapsible navigation. Demonstrate keyboard navigation and responsive shell at desktop and mobile widths. |
| 04 | Financial domain engine | 02 | Implement validated exact arithmetic, currency rounding, obligation and lifecycle rules, schedule primitives and identifier rules. Verify table-driven line, discount, stage, calendar and numbering cases without browser dependencies. |
| 05 | Local database | 02, 04 | Implement Dexie schema, migrations and financial operation contracts. Confirm durable reload, atomic write rollback, multi-tab uniqueness, stale-write handling and PDF/asset Blob round trips. |
| 06 | Business settings and customers | 03, 05 | Configure one business, persistent appearance, terms, logo, currency, sequence preferences and customer/service catalogue. Verify edits and archives keep linked records reachable. |
| 07 | Invoice management | 04, 05, 06 | Build draft editing, lists, search/filter/sort, duplication, cancellation and issuance orchestration. Verify snapshot and lifecycle behaviour with a test renderer. Actual issued PDF composition is accepted in 08. |
| 08 | Professional PDF engine | 07 | Validate the renderer choice and embed Source Sans 3. Verify reference geometry, selectable text, preview, normal and long invoice pagination, receipt composition fixtures and original PDF round trips. Obtain visual reference sign-off before releasing the design. |
| 09 | Payments and receipts | 05, 07, 08 | Verify explicit exact full payment, standalone payments and linked receipts, single receipts under concurrent retries, render and storage failure recovery, reversals and byte-identical re-downloads. |
| 10 | Staged billing | 06, 07, 08, 09 | Verify correct deposit and final amounts, final issuance gated by deposit confirmation, one live invoice per stage, and linked project/receipt history preserved through updates and corrections. |
| 11 | Recurring billing | 04, 05, 07, 09 | Verify all four cadences, month-end and leap cases, open/request reconciliation, missed periods, pause and resume, end rules, future prices, optional invoice, early and late payment, and multiple whole-period allocations. |
| 12 | Overview and financial reporting | 07, 09, 10, 11 | Present user-readable figures, date/currency filters, upcoming and overdue, and customer balances. Verify expected values against fictional ledgers including cancellations, reversals, standalone payments and non-invoiced recurring periods. |
| 13 | Backup and historical migration | 05–12 | Prove round-trip import/export with historical state and asset digests, validated sequence floors and rollback on corruption/quota failure. Review legacy mapping with fictional equivalents and explicit handling for missing originals. |
| 14 | Quality assurance and optimisation | 03–13 | Run local checks and approved browser matrix, accessibility and financial journeys, measure published performance targets, document fixes and record any release blockers. |
| 14A | UI/UX refactoring and visual acceptance | 14 | Apply the principles of Refactoring UI (Adam Wathan and Steve Schoger) to existing workflows; consolidate the design system, refine hierarchy, spacing, typography, states and actions, verify accessibility and responsive behaviour, and obtain visual approval. Recheck the QA baseline before release. See [14A specification](implementations/14a-ui-ux-refactoring.md). |
| 15 | Version 1.0 release | 14A and release authorisation | Verify the approved baseline, resolved release blockers and chosen hosting. Publish only with authorisation, then verify the deployed version, health, PDF workflows and release artifacts. |

## Open decisions and validation gates

| Owner milestone | Outstanding decision |
| --- | --- |
| 02 | Select dependency versions, supported browser policy, provider-compatible navigation base, and the exact CI scope subject to authorisation. |
| 08 | Obtain approved private PDF references or redacted equivalents, settle issued footer and continuation treatment, and validate jsPDF/AutoTable, Source Sans 3 font packaging, glyph coverage and layout metrics. |
| 13 | Review representative legacy file sets privately, confirm which formats can be mapped reliably and how to resolve ambiguous record links or absent originals. Decide whether encrypted backup is part of release, and set tested import size caps. Plain JSON with encoded assets is the baseline design. |
| 14 | Confirm supported test hardware, final fixture size, browser coverage and benchmark configuration. |
| 14A | Approve the refined visual direction, compare before/after fictional journeys, and resolve any functional, accessibility or performance regressions before release. |
| 15 | Select a software licence only with explicit approval and choose commercial production hosting. Confirm any noncommercial demonstration falls within GitHub Pages terms. |

Implementation 04 resolves currency metadata, locale, amount and line-count bounds, and the civil calendar in the [financial domain guide](financial-domain.md). Transactional enforcement belongs to Implementation 05.
