# Implementation 04 — Financial Domain Engine

## 1. Objective and repository

Act as a senior TypeScript engineer specialising in financial correctness, deterministic domain models and rigorous testing. Build the framework-independent financial engine for Invoice Generator. This is a pure domain milestone, not a UI, persistence or PDF implementation.

- Repository: `black-panther-is-mpondo/invoice-generator`
- Base branch: `main`
- Expected main commit: `e63ee4470994e711b938f7c89c4f47682adc899a`
- Existing implementation branch: `implementation/04-financial-domain-engine`
- Archive: `origin/archive/python-legacy` at `922fa04cfc0a54808ad189cf93f79aa23840dd91`
- Original PDF reference: `references/invoice_layout_spec.json`, blob `d11b97ccd00cb3c84dacbeab65cf44bde0d1706f`

Before changing anything, verify repository, remote, working tree, branch and fetched references. Read global and repository AGENTS.md. Continue on the existing implementation branch, which was created from verified main with this specification as its first commit. Preserve that commit; do not recreate the branch or reset to main. Confirm the expected baseline and that the initial branch difference is this specification only, unless the user has explicitly supplied additional work. Preserve unrelated local changes and report unexpected discrepancies.

## 2. Authoritative requirements

Read the current versions of:

- [Repository instructions](../../AGENTS.md)
- [Product scope](../product-scope.md)
- [Architecture](../architecture.md)
- [Financial rules](../financial-rules.md)
- [Database design](../database-design.md)
- [Testing strategy](../testing-strategy.md)
- [Legacy audit](../legacy-audit.md)
- [PDF specification](../pdf-specification.md)
- [Implementation roadmap](../implementation-roadmap.md)
- [Architectural decisions](../decisions/README.md)

The financial rules and database design are authoritative. Inspect the archived calculation and staged-payment modules and relevant tests at the pinned archive commit where useful for regression cases. Do not port legacy Python file-based implementation details, hardcoded cents or legacy numbering for new documents.

Resolve only decisions owned by this milestone. If two specifications conflict or an ambiguity affects financial correctness, identify it explicitly and document a narrowly scoped resolution consistent with approved behaviour; do not silently alter financial policy. If a materially new product decision cannot be resolved safely, report it as a blocker.

## 3. Dependencies and architecture

Research current stable compatible versions of Decimal.js, date-fns and, where justified for boundary parsing, Zod, using official package documentation and npm registry metadata. Verify Node 24, npm 11, TypeScript 6 and peer compatibility with the current lockfile. Install only dependencies genuinely used by the domain. Prefer existing platform functionality or small pure helpers to unnecessary libraries. Do not install Dexie, React Hook Form, PDF libraries or Supabase.

Preserve existing direct dependencies and toolchain versions unless a specific justified compatibility or security correction is required. Use reproducible npm installation, commit the lockfile, and respect strict engines and peer dependencies. Do not use --force or --legacy-peer-deps.

Implement under `src/domain/` with small cohesive modules, for example money/currency, invoice calculations, staged amounts, civil dates, recurring schedules, settlement/lifecycle and document identifiers. Choose concrete filenames based on actual responsibilities. Keep tests adjacent to domain modules. Do not create empty directories, excessive wrappers or speculative interfaces.

The domain may import approved pure libraries but not React, router, DOM/browser APIs, storage, infrastructure, PDF libraries or UI components. No implicit clock, random values, environment locale or process timezone in financial rules. All dates, currency metadata, current states and sequences enter explicitly. Use immutable inputs and deterministic outputs. Return serialisable exact decimal strings and typed value objects suitable for the future persistence boundary. Keep Decimal instances internal where practical. Do not expose multiple competing arithmetic paths.

## 4. Currency catalogue and defaults

Resolve the roadmap's currency catalogue, metadata update process and locale defaults, and document the choices with sources and retrieval dates.

- Use a reviewed bundled list of active supported ISO 4217 monetary currencies with explicit minor-unit exponents, sourced from the official ISO 4217 maintenance agency or other authoritative source cross-checked against it. Include ZAR, USD, EUR, GBP, JPY, KWD and other supported valid currencies with applicable 0, 2, 3 and 4 minor units; explain exclusions of special units, unknown/undefined exponents, test codes and obsolete currencies. Do not invent currency metadata or treat every currency as two decimals.
- Default currency for a new business: ZAR. Make the default a domain constant usable by later settings.
- Currency codes must be validated uppercase supported codes. Unsupported or malformed codes fail explicitly. Do not silently substitute another currency. Freeze the currency and exponent with an obligation/payment/snapshot. Historical frozen metadata must not be silently reinterpreted if the catalogue changes.
- No exchange rates, currency conversion or mixed-currency totals.
- Propose a documented, configurable display locale default appropriate for the initial ZAR use case (e.g. en-ZA), with no change to stored canonical values. Separate exact amount calculation from display; defer UI-specific formatting if appropriate but define its contract and use no binary float to format monetary amounts.
- Commit source provenance, version/as-of date and a repeatable review/update procedure. Avoid live currency API requests at runtime.

## 5. Exact decimal primitives and limits

Use a locally configured Decimal.js constructor/context (do not mutate global Decimal defaults) with at least 80 significant digits for intermediate operations and ROUND_HALF_UP for required rounding. Ensure output is plain decimal notation and canonical for posted currency scale. Never use JavaScript Number, parseFloat, unary plus, Math.round or binary floating-point arithmetic for monetary values or quantities. Integer scale, calendar offsets and sequence counters are separate bounded integer concepts.

Validate untrusted values at runtime; TypeScript alone does not establish validity. Accept exact plain decimal strings under a documented grammar. Reject non-string inputs, exponent notation, grouping, NaN, Infinity, malformed signs, whitespace/ambiguous formats as appropriate to the canonical contract, and oversized input before invoking expensive decimal operations. Specify handling of leading/trailing zeros and negative zero; canonicalise zero consistently without bypassing sign rules.

Implement and document the approved bounds: at most 18 integral and 6 fractional digits for editable inputs, at most 1,000 invoice lines, at most 24 integral digits for individual posted amounts. Reject overflow rather than rounding or truncating silently. Posted input with extra precision is acceptable only when it does not change the exact currency-scale value; use a reasonable explicit raw input length bound before parsing. Distinguish editable rates/quantities from posted monetary values. Confirm these limits and their practical implications against the approved rules; do not casually reduce them. Reports must eventually aggregate beyond individual posted bounds exactly: provide a pure exact aggregation primitive or a documented suitable design with tests, without silently applying the per-posted-value bound to report totals. Ensure finite precision cannot truncate an accepted calculation; bound work or use exact integer minor-unit aggregation where necessary.

Expose reusable validated parsing, rounding, equality, comparison, addition/subtraction and canonicalisation only as needed by the implemented rules. Do not permit cross-currency arithmetic. Errors must carry stable machine-readable codes or a comparably clear typed contract and useful context. Do not swallow errors or return a plausible zero for invalid data.

## 6. Invoice calculations

Implement one pure authoritative calculator for standard/ad hoc invoice line amounts and totals:

1. Require one or more lines for issuance calculations; enforce the 1,000-line cap.
2. Validate positive quantity and nonnegative unit rate. Preserve meaningful sub-minor rate and quantity precision.
3. Multiply exact values and round each line independently half-up to the currency exponent.
4. Sum the rounded line values exactly.
5. Apply at most one discount: none, fixed or percentage (closed discriminated type).
6. Fixed discount is nonnegative, rounded once, and may not exceed the subtotal after rounding.
7. Percentage discount is in [0,100], applied to rounded subtotal and rounded half-up once.
8. Total = subtotal minus discount. Zero total is valid and has no payable amount. Negative totals are invalid.
9. Return exact line totals, subtotal, discount and total, currency and scale in immutable serialisable results. Preserve line order. Do not trust externally supplied computed amounts as inputs.

Examples to verify: two ZAR lines at quantity 1 and rate 0.335 yield 0.34 each and subtotal 0.68; JPY rate 1.5 at quantity 1 yields 2; KWD supports exact three-decimal posted values. Test 1.005, fractional quantities, very large values, line-rounding versus subtotal-rounding, both discount types, 100% discount, discounts exceeding subtotal after rounding, zero-rate lines and overflow boundaries.

## 7. Staged project amounts and gates

Calculate one agreed strictly positive project value at exact currency precision; require 0 < deposit percent < 100. Deposit is agreed total times percent divided by 100, rounded half-up once; final = agreed total minus deposit. Require both rounded stages strictly positive. Reject, for example, ZAR 0.01 if no two positive stages are possible. Enforce deposit + final = agreed total exactly and avoid independent rounding of the final.

Implement reusable pure gates for deposit/final invoice eligibility using explicit project, stage, invoice and settlement state. Terms, currency, customer and computed amounts freeze at first numbering. Stage charges equal frozen amounts and permit no additional invoice discount. Final issuance is allowed only after full deposit settlement. Prevent parallel live numbered invoices for one stage; permit replacement after a cancelled unpaid or voided reservation with a new identifier for the same obligation. Block deposit reversal while a final numbered invoice is pending or issued. Preserve original history; state checks must not mutate stored inputs. Implement only domain decisions; atomic enforcement belongs to future transactions.

## 8. Civil dates and payment terms

Use validated ISO YYYY-MM-DD civil dates with explicit Gregorian leap-year/day validation. Reject impossible dates and malformed values; choose a documented supported year/date range that safely handles four-digit document years and arithmetic overflow. Do not use ambiguous Date.parse, local-midnight conversion, ISO timestamp truncation or host timezone behaviour. Use date-fns or another justified pure calendar approach with UTC/civil semantics. Test across timezone environments and DST boundaries.

Implement comparison, day addition, month/year offset from an original anchor, last day of month, and weekday as needed. Accept business today explicitly; timezone-to-civil-date conversion belongs to the clock/adapter boundary (do not silently consult Date.now). Default payment terms: two calendar days for ordinary, ad hoc, deposit and final invoices; configurable nonnegative integer days with safe overflow checks. Explicit ordinary due date cannot precede issue date. Recurring invoice due date inherits the frozen period due date even when invoiced late. Received date may be backdated or early relative to an obligation but must not be after business today. Keep document date, issue date, due date, payment received date and commit timestamps distinct. Overdue means open positive obligation with due date strictly before the balance date.

## 9. Recurring schedule engine

Implement deterministic primitives for weekly, monthly, quarterly and annual schedules. Anchor each boundary to the original civil start date; weekly +7n days, monthly +n months, quarterly +3n months, annual +12n months. Clamp original day to last valid day of target month, without cumulative drift. A Jan 31 anchor yields Feb 28/29 then Mar 31; annual Feb 29 returns to Feb 29 in the next leap year. Use half-open periods [start, next boundary), with inclusive end for display. Period identity is plan ID plus start date; no time-of-day dependence.

- End date is inclusive last eligible period start, not a truncation date; eligible periods retain their full duration and price. No proration. Reject invalid date ordering.
- End-of-period due date = last included civil day.
- Weekly fixed day = selected ISO weekday within the seven-day interval (1–7).
- Month-based fixed day = first configured day-of-month on or after start, clamped per candidate month; if outside the period, use last included day. Validate day 1–31.
- Support calculation of a specific indexed period and bounded enumeration through a supplied cutoff or explicitly requested future period. Avoid unbounded loops from malicious or extremely old anchors; define a finite page/batch limit and continuation mechanism or index-based contract. No persistent reconciliation, background job or automatic invoice creation.
- Validate initial charge and future-effective prices; round half-up to currency units and require strictly positive rounded charge. Reject zero/negative and positive values rounding to zero (ZAR 0.004 invalid, 0.005 -> 0.01). Validate price changes on a future eligible boundary; refuse rewriting a materialised period. Select effective price by start date from ordered unique versions and preserve frozen materialised values.
- Represent active/paused/cancelled lifecycle and effective history sufficiently for pure eligibility/projection rules. After reconciling through today under prior state, changes affect future starts from tomorrow; resume on the original grid. Existing materialised obligations survive plan pause/cancellation unless explicitly cancelled. Do not generate periods for excluded lifecycle intervals. Define transition guards and test cancellation, pause/resume boundaries, future periods, price changes, gaps and end-date inclusion.
- Optional invoice represents one period, not a second obligation. A settled period may be invoiced later at full frozen charge with applied settlement and zero still due; cancelling an optional unpaid invoice must not cancel its period.

Implement pure schedule and eligibility functions now. Database insertion, state-change orchestration and real recurring screens belong to later milestones.

## 10. Settlement and obligation invariants

Design small typed domain checks against explicit immutable inputs. Distinguish invoice and billing-period obligations, allocations, standalone payments, reversals and document issuance state. Implement:

- Full settlement only; original confirmed payments and allocations strictly positive and currency-exact.
- A standard, deposit or final payment has exactly one invoice allocation target. A recurring payment may cover one or several explicitly selected complete periods of the same plan, even nonconsecutive periods; it must target period IDs rather than associated invoice IDs. All targets share business, customer and currency/scale. No duplicate target IDs, arbitrary partial payments, zero allocations, mixed plans or cross-currency settlement.
- Validate each selected amount equals the entire open obligation, the signed sum of allocations equals the payment and no target has active settlement. Reject ineligible/cancelled/pending obligations and artificial payments for zero invoices. A standalone payment has a stated nonblank purpose and no allocations; use positive amount and explicit received date.
- Reversal validation and pure compensation values: one full reversal only, original payment immutable, negative exact amount and corresponding negative allocations linked to originals; standalone reversal has none. Enforce dependent-final restrictions and active document/settlement rules. No bank refund semantics.
- Pure transition guards for draft -> pending_pdf -> issued -> cancelled, pending_pdf -> void; receipt pending_pdf -> issued or void; confirmed/unreversed payment prerequisite for receipt; no receipt creation from an invoice alone. Prevent illegal direct transitions, cancellation of settled ordinary/staged invoice without reversal, period cancellation with live invoice or settlement, and finalisation after void. Pending invoice blocks settlement, reversal and cancellation of its obligation; pending receipt is voided upon reversal; issued receipt remains original.
- One live settlement per obligation and one receipt per payment are future transactional guarantees, not claims about this pure engine. Accept explicit existing state/IDs and return decision or typed failure. Do not create in-memory counters, fake repositories or claim idempotency across processes. Document which checks must be repeated inside Implementation 05 transactions.
- Provide small reusable amount/eligibility helpers for current outstanding and overdue if justified. Full historical reporting projections belong to Implementation 12; avoid double-counting recurring invoice plus period.

Keep payment confirmation and receipt generation separate operations. Do not implement actual payment/receipt application use cases, duplicate transfer detection workflows, request hashing, snapshots of mutable customer profiles or PDF orchestration now. Define their pure preconditions where relevant.

## 11. Document identifiers and filenames

Implement pure deterministic identifier generation from validated kind, frozen document civil date, caller-supplied positive safe-integer sequence and frozen customer name.

- Invoice: `inv_{year}_{sequence}_{client_name}`
- Receipt: `rct_{year}_{sequence}_{client_name}`
- Minimum three-digit padding, expanding after 999. Year from frozen document date, not current system clock. Receipt reservation date differs from payment received date.
- Trim and Unicode-normalise NFKD, remove combining marks, lowercase, replace runs outside ASCII a–z and 0–9 with one underscore, trim underscores, cap at 48 ASCII characters, trim again, fallback `client`. Test accents, non-Latin-only names, Windows reserved words, slashes, traversal, punctuation, empty names, long names and slug collisions. Unique sequence carries uniqueness.
- Filename is identifier + .pdf; for one monthly period add _YYYY_MM; one weekly/quarterly/annual period add _YYYY_MM_DD using start. For multiple periods use sorted first and last labels separated by _to_. Validate nonempty distinct period dates, consistent cadence and applicable obligation type; do not lose the explicit list of covered periods in future snapshots. Do not append period suffix to ordinary/staged documents without periods.
- Example: `rct_2026_002_example_company_2026_12.pdf`.
- Verify ASCII basenames below 120 bytes and Windows safety, including longest safe sequence and two longest date labels. If the approved bound is mathematically inconsistent with another requirement, document the exact calculation and propose a narrow safe correction rather than silently shortening identifiers.
- Provide pure sequence validation, namespace year/kind derivation and upward-only floor arithmetic as useful. Test annual rollover, initial sequence 1, configured higher start, >999, safe integer exhaustion and invalid values. Actual transactional allocation, unique indexes, no reuse across failures, concurrency, restore high-water guarantees and historical import collision handling belong to later milestones. Do not implement a mutable sequence generator.
- Historical identifiers remain unchanged; do not apply new slug rules to existing document numbers. Historical safe aliases/import are deferred to Implementation 13 unless a shared pure helper is essential.

## 12. Tests and financial verification

Use Vitest's Node environment for all domain tests. No jsdom, browser, network, filesystem or database dependency in these tests. Use table-driven cases with readable names, deterministic inputs and independent expected values. Port relevant archived test outcomes and add coverage of new financial invariants.

Test valid paths, malformed runtime values, each boundary and failure rule above. Include:

- Currency exponent 0, 2, 3 and 4, unsupported codes, frozen-scale handling.
- Exact decimal grammar, raw length caps, input/posted bounds, zero/negative handling, sub-minor precision and large arithmetic.
- Line/discount rounding and staged arithmetic; 1 and 1,000 lines accepted, 0 and 1,001 rejected.
- Deterministic invariant checks over representative values: sum of rounded lines, nonnegative totals, stage conservation, full allocations, reversal negation, canonical strings; use independent BigInt minor-unit reference calculations for representative cases where useful. No tests that merely restate implementation internals or depend on the same helper for expected values.
- Month-end/leap/year transitions; all four cadences; fixed-day and last-day rules; end inclusion; future and missing periods; bounded enumeration and price/lifecycle histories.
- Date validation, DST and host timezone independence. Run domain tests under at least UTC and another materially different timezone with cross-platform commands or isolated Node processes.
- Identifier/filename and sequence boundary tests.
- Valid and forbidden lifecycle, settlement, stage, cancellation, reversal and receipt transitions.

Measure meaningful domain coverage, especially branches in financial rules. Target at least 95% line and 90% branch coverage for new domain code; report actual results and any justified uncovered branches. If adding the Vitest coverage provider, use a compatible pinned dev dependency and keep artifacts ignored. Do not inflate coverage by excluding difficult rules or writing vacuous assertions. Do not weaken existing tests.

## 13. Performance, security and integration boundaries

Avoid importing the new domain into the shell solely to demonstrate it. The current website should remain visually/functionally unchanged. Keep the engine tree-shakeable and free of external runtime network requests. Validate length/count/range bounds before expensive operations; no uncontrolled enumeration or unbounded input parsing. Use deterministic algorithms and no mutable module-level business state. Review dependency advisories and provenance; never blindly apply breaking npm audit fixes.

Compare production output with Implementation 03 reported baseline: JS 347.37 kB (gzip 112.41), CSS 16.91 kB (gzip 4.44), font 48.25 kB. Because the domain is not yet wired into the UI, avoid bundling it in the initial app. Report actual build sizes and explain material changes.

## 14. Documentation

Update README milestone status and document the domain modules, how later use cases should consume them, commands to run tests and currency/date decisions. Add a concise ADR or dedicated domain guide for precision/metadata/calendar choices and error contracts, linking it from the documentation index. Record currency source provenance and update procedure, locale default, input/posted limits, exact aggregate semantics and any date-range choice. Keep financial rules and roadmap consistent with resolved decisions without changing approved semantics. Document pure versus transactional responsibilities and remaining open decisions.

Retain this specification as a version-controlled implementation record. Preserve Implementation 03 specification and original numerical PDF reference. No real financial information or screenshots in Git.

## 15. Explicit exclusions

No new UI, navigation, themes, forms, dashboard, database/Dexie, application repository implementation, actual invoice/payment/receipt workflows, PDF generation, historical import, backups, cloud, Supabase, authentication, email, reminders, payment gateways, FX conversion, tax/VAT, hosted CI, deployment or software licence change. No changes to archive, previous implementation branches or global AGENTS.md. Do not implement future milestones merely because the financial rules describe them.

## 16. Verification and acceptance

Run and report:

1. Dependency installation and clean reproducible npm ci; inspect lockfile diff and new dependencies.
2. npm run check (formatting, lint, tests, strict typechecking, production build).
3. Domain-specific tests and coverage including alternate timezone verification.
4. npm run test:e2e to preserve existing shell/static-hosting behaviour. Use existing Chromium tests; do not expand browser matrix unnecessarily.
5. Full and production npm audit; report actual findings and mitigations.
6. Production bundle size comparison.
7. Documentation links, git diff --check, staged privacy review, domain import/dependency boundary review.
8. Verify unchanged main, archive, original numerical PDF reference and approved shell.

Do not claim unexecuted checks passed. Report environment blockers honestly. Acceptance requires correct deterministic monetary, calendar, numbering and eligibility primitives; runtime validation and typed errors; meaningful passing domain and existing regression tests; no unintended UI changes or domain-to-browser dependency; reproducible build; documented decisions; no private data; and a published implementation branch. Report any unresolved financially material edge cases before requesting review.

## 17. Git and final report

Continue on `implementation/04-financial-domain-engine`. Commit implementation changes using:

`feat: implement deterministic financial domain engine`

Push only this branch, verify remote commit/tree match and leave the working tree clean. If local Git authentication fails, report the exact error without credentials and use an authorised publishing alternative only if available. Do not merge, push to main, force-push, delete branches, run hosted workflows or deploy.

Final report: repository/branch/base/final SHA/commit message; domain module responsibilities and public contracts; dependencies and version rationale; currency catalogue/provenance/locale/limits; rounding and calendar decisions; concrete worked test examples; implemented lifecycle gates and remaining transactional responsibilities; test counts and coverage, timezone checks, consolidated check/E2E results, audit findings, build sizes and comparison; changed files, assumptions, limitations, unexecuted checks, blockers and push verification. Distinguish actual verification from proposed behaviour. Leave the branch for independent review before any merge.
