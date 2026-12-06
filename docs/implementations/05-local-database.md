# Implementation 05 — Local Database

## 1. Objective and baseline

Act as a senior TypeScript and database engineer specialising in browser persistence, transactional financial ledgers, data integrity, concurrency and recoverability.

Implement the durable local ledger using Dexie over IndexedDB, with versioned record schemas, business-scoped application ports, transaction-level financial operations and rigorous adapter integration tests. The existing domain engine is the sole financial calculation authority. This milestone builds the storage and operation contracts; it does not introduce financial screens or PDF rendering.

- Repository: `black-panther-is-mpondo/invoice-generator`
- Base branch: `main`
- Expected main commit: `326ec4d655994a0332083c19da05457462844056`
- Existing implementation branch: `implementation/05-local-database`
- Legacy archive: `origin/archive/python-legacy` at `922fa04cfc0a54808ad189cf93f79aa23840dd91`
- Original PDF reference blob: `d11b97ccd00cb3c84dacbeab65cf44bde0d1706f`

Verify repository, remote, clean or understood working tree, global and repository AGENTS.md, fetched references and actual base. The implementation branch already exists from verified main; this specification is its initial documentation commit. Continue on it without recreating or resetting it. Confirm the only initial branch change is the specification unless additional user-authorised work exists. Preserve unrelated local changes and report unexpected discrepancies.

## 2. Authoritative requirements

Read:

- [Repository instructions](../../AGENTS.md)
- [Product scope](../product-scope.md)
- [Architecture](../architecture.md)
- [Database design](../database-design.md)
- [Financial rules](../financial-rules.md)
- [Financial domain guide](../financial-domain.md)
- [Testing strategy](../testing-strategy.md)
- [Implementation roadmap](../implementation-roadmap.md)
- [Document issuance decision](../decisions/002-document-issuance.md)
- [Implementation 04](04-financial-domain-engine.md)

Inspect actual domain exports and regression tests at the base, especially settlement, recurring, stages, numbering, date and lifecycle guards, including the corrected reversal effective-date window and frozen native stage validation. Do not bypass those rules with a parallel calculator or validation policy.

Treat approved financial rules and database design as authoritative. Resolve physical IndexedDB representation choices explicitly in a concise storage design guide. If a conflict requires changing financial policy, document the issue and report a blocker rather than silently redefining it.

## 3. Dependencies and boundaries

Research stable compatible versions of Dexie, Zod (runtime storage schemas), and fake-indexeddb (Node integration tests) using official documentation and package registry metadata. Pin selected versions and justify actual usage. Keep existing Node 24/npm 11/TypeScript 6/Vite/Vitest versions unless a necessary compatibility/security correction is identified. Preserve reproducible lockfile and strict engine/peer rules; no --force or --legacy-peer-deps.

Use the approved modular monolith:
- `src/domain/`: pure financial rules; never import Dexie, Zod persistence schemas, browser APIs, adapters, or UI.
- `src/application/`: transport-independent command/query contracts, business-scoped operation ports, clock/ID and error boundaries as required. No Dexie imports or generic unrestricted financial CRUD.
- `src/infrastructure/`: Dexie database, schema versions, runtime record decoders, concrete operation adapters, browser storage and clock helpers as needed.
- `src/app/`: composition boundary only; do not wire financial storage into the live shell merely to demonstrate it.

Create only necessary modules. Avoid repositories that expose writable tables to feature code, speculative abstractions, Redux, temporary backend, or server. Use narrowly scoped database internals for testing. Keep persistence row types and mapping distinct from domain branded values. Domain objects that use nonserialisable validation markers must be decoded/reconstructed from plain persisted records.

## 4. Physical schema and records

Implement all 15 logical stores in database-design.md, with explicit versioned row types and schema declarations:

| Store | Role |
| --- | --- |
| businesses | Business identity and current profile |
| customers | Reusable customer profiles |
| services | Reusable service catalogue |
| projects | Staged project terms and live stage pointers |
| recurring_plans | Schedule, prices, lifecycle and reconciliation |
| billing_periods | Frozen recurring obligations |
| invoices | Drafts, numbered invoices, state and frozen payload |
| invoice_items | Ordered line items |
| payments | Immutable confirmed originals and compensations |
| payment_allocations | Immutable allocations and linked reversals |
| receipts | Payment-linked receipt records |
| documents | Document and logo metadata, original binary artifacts |
| document_sequences | Business/kind/year numbering state |
| audit_events | Append-only operation history |
| settings | Business preferences and ledger generation/revision |

The logical table/store names may map to idiomatic TypeScript field names; document the mapping. Use immutable UUID primary keys. Every non-business record has a business ID. Use opaque UUID strings generated at the adapter/command boundary, not inside domain calculations. Validate UUID syntax, timestamps in UTC, civil dates, enums, decimal strings, currency/scale, discriminated states, required/conditional fields and bounded collections. Do not use Number to store monetary amounts. New selections use supported currency metadata; historical frozen scale must be preserved.

Implement the compound indexes, uniqueness rules and sparse unique keys in database-design.md. Use scalar or valid IndexedDB compound keys; never index null, undefined, boolean or object values as if they were valid keys. Missing state-dependent keys must be omitted where sparse uniqueness is intended. For polymorphic owners, derive an unambiguous owner key (kind + ID), and verify ownership and relationships in transactions. Document actual indexes, state-dependent key rules and any justified physical deviations.

Hard guarantees include unique plan/start, invoice/line position, business/kind/year sequence row, business/folded document identifier, business/kind/year/number, one document per numbered owner, one receipt per payment, one reversal per original, unique reversed allocation, and payment operation key. Do not make customer names or service names unique. Maintain live-settlement and active-stage/period invoice pointers with atomic relationship checks; add sparse unique keys for live links if justified, without destroying historical allocations. Ensure there cannot be two live allocations for an obligation even under concurrent commands.

Metadata lists and queries must not load document/logo Blob bytes. Use a documented physical binary-store separation (e.g. a dedicated document_blobs table keyed by document ID) if necessary to avoid IndexedDB value deserialisation in list paths. Such an extra physical store is permissible, with one-to-one ownership, transactional consistency, upgrade and future backup mapping documented. Keep the 15 logical entities unchanged.

## 5. Runtime validation and record integrity

Use version-specific runtime decoders for every stored record, and validate untrusted write requests at the application/storage boundary. Prefer small reusable schemas for UUIDs, instant/civil dates, currencies, amounts, references and discriminated variants. Reuse domain parsers and calculations; do not duplicate financial rounding or date rules in Zod.

Separate storage-shape validation from operation-level graph/invariant checks. Validate every record participating in a decision, even if previously read by a UI. Reject malformed records and broken cross-business, customer or currency relationships with typed errors rather than coercion, deletion or silent repair. Reject inconsistent numbered states, missing required frozen payloads, invalid pointers, unsigned reversals, duplicate links and mismatched amounts.

Use bounded reasonable lengths/counts for raw inputs, compatible with approved domain limits. Document limits that are implementation decisions; don't silently impose narrower financial amount/line limits. Treat snapshots as immutable serialisable values; no mutable shared references or rehydrating issued data from current profiles. Native project terms must pass the corrected stage arithmetic validation. Historical exceptions and whole-ledger import validation belong to Implementation 13.

Define stable error contracts for validation, not found, scope mismatch, stale revision/generation, conflict/duplicate, idempotency mismatch, sequence exhaustion, invalid state, storage unavailable, quota and transaction/upgrade errors. Preserve useful cause context without exposing private record contents, and distinguish retryable from nonretryable cases. Do not turn every exception into a generic success/fallback.

## 6. Database lifecycle, bootstrap and versioning

Choose a stable explicitly named database for this app, separate from fixture/test databases. Use an injectable database name and IndexedDB dependencies where needed for isolated tests. No default business creation at module import, page load or test discovery. Do not write fictional sample business data into a real user's ledger.

Provide explicit open/close and idempotent bootstrap operations to create/select the one active V1 business and its settings atomically. Bootstrap uses supplied validated business identity and IANA timezone, real application IDs, UTC timestamps, ZAR default, en-ZA configurable display locale, two-calendar-day default terms and system appearance. Keep nonfinancial interface preferences already implemented in localStorage functional; explain later migration/integration without creating conflicting theme authorities. Define how active business identity is determined without introducing a multi-business UI. Test concurrent bootstrap calls and prevent accidental second active business.

Use explicit Dexie schema version 1 with a clear sequential upgrade mechanism. Do not manufacture a production version 2 just to demonstrate migrations. Test the migration mechanism with isolated versioned fixtures or a test-only subsequent version, including upgrade success, transactional failure/rollback, blocked upgrade and stale connection closure. Close stale connections on versionchange; surface reload-required/blocked states without silent data deletion or indefinite hangs. Never reset the database automatically on failed open, corrupt data, quota or schema mismatch. Document forward-only upgrade policy and safe recovery paths. Actual historical import and restore workflows remain later work.

Provide browser storage capability helpers for supported storage estimate/persisted/persist requests with feature detection and safe failures; do not request persistence automatically or promise durability. Document origin, browser profile, private browsing, eviction, quota and user clearing risks. No financial localStorage fallback.

## 7. Transaction execution contract

Every business mutation must be a bounded operation over its complete read/write store scope. Re-read current records, ownership, expected revision, ledger generation and invariants inside the same read-write transaction. Include settings/ledger state in each business mutation. Update the ledger revision once per successfully applied operation; idempotent retries must not increment it or append extra audit events. Handle revision overflow safely.

Use expected ledger generation on commands to prevent a stale pre-restore context from writing. Use record-specific expected revisions for editable or state-dependent changes. Do not require every unrelated command to match a global ledger revision unless the operation truly depends on the full ledger; otherwise unrelated edits would conflict unnecessarily. Recheck expected state/revision for async completion. Document which operations require each concurrency token.

No render, file read, fetch, Web Crypto digest, user interaction, long CPU work, timers or unrelated async work inside IndexedDB transactions. Prepare validated canonical request material and digests outside, re-read authoritative state and recompute relevant calculations inside, and recheck prepared data against current state. Do not trust caller-supplied digests, calculated totals, business ownership or frozen snapshots. Return results only after transaction commit, not after the first successful put. Catch and translate failures outside the transaction so write failures abort all affected stores. Avoid swallowing errors that permit partial commit.

Use explicit operation-level contracts for bootstrap, profile/settings/customer/service writes, draft save/duplicate, invoice/receipt reservation, finalise/void, confirm/reverse payment, cancellation and recurring reconciliation/state changes. Implement storage adapters and the minimal supporting application ports now; defer full UI orchestration and renderer/file delivery to the appropriate milestones. Test using real persisted records through these contracts, not merely independent generic CRUD calls.

## 8. Idempotency and audit

Implement retry-safe operations for financial writes, especially reservation, payment confirmation, reversal, finalisation, voiding/cancellation and reconciliation. Define a stable operation UUID and phase semantics. Canonicalise the request deterministically, with explicit field ordering or a documented canonical serialisation, preserving meaningful array order and exact decimal values. Compute a SHA-256 request digest outside the transaction using a trusted implementation, with no private data logged. Include every behaviour-affecting input (scope, command kind, target, meaningful dates, amounts, reason, expected state as appropriate), not transient retries, incidental timestamps or newly generated IDs that would break a legitimate retry. Document equivalence and conflict policy.

Use an atomic receipt of operation outcome (typed audit phase/result reference or a justified dedicated operation store) with a unique business/operation/phase identity. Do not store unnecessary copies of private payloads in audit. Same committed key and same canonical request returns existing immutable result/reference without another number, payment, receipt, audit event or revision increment. Same key and different material request returns conflict. Check business generation before returning stale outcomes after a future restore. A transaction that aborts must leave neither claimed number nor committed operation marker. Test lost response, two concurrent same-key requests, conflicting same-key requests and retry across reopened connections.

Audit events are append-only and record operation ID, subject, UTC instant, effective civil date, business and minimal typed related IDs/metadata, reason or digest where applicable. Multiple legitimate phases can share one operation ID, but one completion per phase. Validate audit uniqueness without using an overly broad unique index that rejects legitimate phases.

## 9. Business-scoped profile and draft operations

Provide minimal storage operations for future settings/customer/service features, not their UI. Bootstrap and update business/settings with expected revision and validated timezone, currency preference, locale and terms. Keep business/customer/service archive semantics: archive rather than delete a referenced record; preserve existing relationships and historical displays. Define whether archived entities may be used for new obligations consistent with approved requirements, document the choice, and preserve access to historical records. Protect current active business from unintended archival.

Save draft invoice and ordered items atomically, with ownership checks, editable-line limits, canonical values and revision updates. Validate stored calculations using the existing domain engine; if incomplete draft content is supported, explicitly distinguish incomplete draft from issueable invoice and prohibit reserving invalid drafts. No document number, issued PDF, settlement, payment or receipt from a draft save. Do not allow normal draft edit to mutate numbered records. Duplicate from an eligible source by copying editable content only into a fresh ordinary draft: new UUIDs, no number, document link, stage/period, settlement or frozen payload. Respect editable-rate limits when duplicating a frozen charge; report explicit validation failure rather than truncating.

Create minimal project/plan records through validated operations or a clearly defined creation contract that enables all transactional tests. Freeze project terms, customer, currency and stage amounts at first numbering. Validate plan terms and initial price using domain functions. Keep current plan state and effective history consistent. No feature screen or broad CRUD API.

## 10. Document sequences and reservation

Implement independent per-business, per-kind, per-calendar-year counters. Year comes from the frozen document date, not UTC instant or payment received date. Use domain sequence validation and identifier/filename builders. Initial next value 1 unless an authorised upward-only floor is configured. Test independent years, kinds, businesses and values beyond 999.

Claim sequence, enforce unique identifiers/folded identifiers and numeric namespace, freeze payload, create owner/document reservation, set applicable stage/period pointer, append audit and advance revision in one transaction. Do not publish a number before commit. Aborted uncommitted reservations may retry the same next number; committed reservations (including void, cancelled, failed rendering) never recycle. Represent exhaustion explicitly after Number.MAX_SAFE_INTEGER without unsafe arithmetic or wrapping. Document floor semantics, especially after exhaustion. Provide future restore high-water contract; actual imported reconciliation/restore stays in Implementation 13.

Invoice reservation must reload draft, items, business, customer, settings, applicable project/period and logo version. Recalculate native totals; validate issue/due dates and relevant lifecycle. Numbered payload includes immutable issuer and customer details, logo reference, exact lines and totals, currency/scale, dates, terms, notes, identifier, relevant stage/period context and prior applied settlement for recurring invoices. Use the stage and recurring invoice charge functions. A stage reservation requires the appropriate frozen amount, validated dependencies and no other live stage. An optional recurring invoice represents exactly one period and may materialise an eligible future period atomically. Never turn a recurring invoice into a second payable obligation. Pending invoice has no posting/payment effect.

Receipt reservation must reload the confirmed unreversed payment, frozen receipt inputs and relevant links. Use business today as receipt document date at reservation; received date remains distinct. A retry uses the existing reservation or issued original, never a second receipt or number. If an existing receipt is void/reversed, reject inappropriate issuance. One receipt for a complete multi-period payment.

Snapshot schema/version and renderer profile must be explicit. Derive frozen payloads from transaction-loaded records and domain outputs, not a caller-supplied mutable snapshot. Include enough information for Implementation 08 rendering without requiring future mutable profile reads. No actual PDF renderer, preview or download UI.

## 11. Binary assets, finalisation and recovery

Store immutable versioned logo assets and issued PDF bytes as Blob-compatible binary data with MIME, byte length and SHA-256 metadata. If using separate physical blob storage, enforce atomic one-to-one metadata/bytes ownership. Validate logo raster type, byte/pixel bounds and applicable magic bytes at a documented adapter boundary; do not support executable SVG/HTML as logos. Detailed logo upload UX belongs to Implementation 06. Use bounded fictional Blob fixtures; never commit real logo, invoice or receipt files.

Accept prepared renderer output outside transactions. Verify expected MIME/size/digest and byte association before the write; do not trust claimed hash or unrelated metadata. Structural PDF/visual validation remains Implementation 08. Within finalisation, reload expected reservation identity/state and frozen payload version, verify applicable owner/payment still eligible, store original bytes/hash, mark issued, update owner state, append audit and advance revision atomically. Do not publish partial artifacts or allow overwrite of issued original bytes. Retry a completed matching operation by returning stored original; reject contradictory output according to a documented idempotency contract without replacing bytes.

Void a pending invoice reservation only through a legal transition; retain claimed identifier and audit history, release active stage/period invoice pointer, prevent late renderer completion. Receipt pending reservation is voided on reversal, not freely renumbered after render failure. Preserve prior payment and same reservation on rendering or finalisation failure. Cancellation of issued documents keeps original artifact, snapshot and number; handle missing-original flag for future historical imports without pretending missing bytes are original.

Read original binary by business-scoped document ID only after checking metadata and issued status as applicable. Allow historical cancelled/reversed document originals to remain accessible. Metadata list projections must avoid reading Blob payloads. Test original digest after profile edits, logo replacement, cancellation/reversal, failed writes and reload.

## 12. Payment confirmation and reversal transactions

Use `validatePayment` on authoritative transaction-loaded obligation state. Require explicit manual confirmation, exact currency-scale positive payment, valid business/customer, received date <= business today, payment method and optional reference as specified; standalone purpose mandatory. Do not accept zero, arbitrary partial settlement, extra precision changing value, wrong amount or cross-currency/business/customer allocation.

Allocated standard/staged payment targets one issued non-recurring invoice; recurring payment targets selected complete periods of one plan, not their optional invoices. Validate one or several nonconsecutive periods, including explicitly selected eligible future periods. Materialise future obligations within the same transaction where necessary. Re-read pending/cancelled/active-settlement state, all allocations and applicable project/plan dependencies. Enforce one active allocation per obligation under concurrent writes. Write immutable payment, allocation rows, live pointers, receipt input snapshot, audit and revision atomically. No receipt creation as a side effect of payment confirmation.

Freeze receipt inputs at confirmation: issuer/customer/immutable logo, amount and currency, received date, reference/method, purpose, complete allocation set, applicable linked document identifiers at confirmation, stage/project balance and period information. Do not derive these from later mutable settings.

Implement deterministic duplicate-candidate lookup by normalised reference and customer/currency/amount/date. A reference is not a unique bank transaction ID. Different operation keys with a plausible duplicate must require explicit review/confirmation of the legitimate separate transfer before commit. Recheck candidates inside transaction, including concurrent arrival after initial review; tie acknowledgement to the actual reviewed candidate identities or equivalent stale-review-safe contract. Same-key retry is not a new transfer. No automatic bank verification or payment gateway. Document exact normalisation and candidate matching semantics.

Use corrected `reversePayment` with explicitly supplied business today. Require original received date <= effective reversal date <= business today; immutable original, one full compensating entry, matching signed negative allocations linked to originals, no duplicate reversal, no active dependent final invoice when reversing deposit. Load all applicable targets and receipt; verify ownership and active pointers. Clear settlements, reopen valid obligations, void pending receipt and preserve issued receipt original, write reason/audit/revision atomically. Do not initiate bank refunds. Pending invoice blocks settlement/reversal/cancellation until resolved. Re-read dependencies before committing; no stale state assumptions.

## 13. Cancellation and recurring transactions

Implement legal invoice/period cancellation with reason and effective date, preserving records, claimed numbers and originals. Settled ordinary/staged invoice requires reversal first. An optional recurring invoice may be cancelled without cancelling its period or payment; period cancellation requires no active associated invoice or settlement. Release only the correct active pointer. Validate project cancellation dependencies where exposing a cancellation operation; never erase stage history.

Use validated schedule and domain projection functions for recurring reconciliation. Unique plan/start; preserve materialised price, description, due date, currency and settlement even if later schedule eligibility changes. Reconcile through supplied business today in bounded repeatable batches (domain limit 100 grid positions); persist cursor and audit/revision progress atomically. Handle paused gaps and end bounds without hanging. A repeated reconciliation with no new work must not create duplicates or misleading revision/audit churn. Recheck plan revision and cursor when competing writers run. Ensure the cursor never skips eligible obligations after concurrent changes; document cursor semantics and invariant. Future materialisation does not advance the through-today cursor past skipped starts.

Before state change, reconcile through today under prior state, then verify reconciliation completeness and expected plan revision within the final change transaction. Changes apply immediately for commands, from tomorrow to eligible starts; resume on original grid, existing future materialised obligations remain valid. Price changes must be future eligible boundaries and must not rewrite any materialised period; validate affected existing starts inside transaction. Test races between reconciliation, price changes and early materialisation. Do not introduce timers, background jobs, automatic invoice/payment generation or proration.

## 14. Queries and storage boundaries

Expose only useful business-scoped read contracts needed to test and support later features: current business/settings, customer/service retrieval, draft with ordered lines, invoice/document/receipt metadata and original binary, project/period history, current payment/allocation state, sequence/audit lookup and pending reservation recovery. Keep pagination/index strategy suitable for future list screens; avoid unbounded whole-ledger reads for normal operations and avoid reading binary bytes in metadata paths. Full reporting/filter UX belongs to later milestones.

Provide a reload/cross-tab notification mechanism only as needed for lifecycle integration; correctness must rely on database transactions and constraints, not event delivery or an in-memory mutex. Document how later UI queries refresh after commits and how stale generation/version is handled. Independent browser origins/profiles/devices remain separate ledgers, not a synchronised database. No cloud, authentication or remote storage.

## 15. Tests and failure injection

Keep existing domain and shell tests unchanged except genuinely necessary integration/format adjustments. Use Vitest Node environment with fake-indexeddb for fast isolated adapter integration tests. Do not present fake-indexeddb as proof of real browser behaviour. Ensure each test database is unique and closed/deleted only by test harness. Use deterministic IDs/clock, fictional data and small fixtures. Test through public operation ports and inspect persisted rows where necessary. Introduce narrowly scoped deterministic failure injection or transaction-abort probes that are unavailable to production UI; avoid fake success paths.

Cover at minimum:
- All stores, schema/version and runtime validation; UUID/scope/currency/state mismatches and sparse/compound uniqueness.
- Atomic bootstrap, default settings, reload/close/reopen, stale record revisions, stale generation, archive and snapshot preservation.
- Concurrent operations using two independent database connections: same namespace number reservation, same draft/stage/period, one live settlement, one receipt, one reversal and one recurring start. Test distinct valid reservations receive distinct numbers; competing invalid commands reject or return matching idempotent outcome. Use actual overlapping transactions, not sequential mock calls.
- Independent business/kind/year namespaces, upward floors, >999, safe-integer exhaustion, aborted sequence claim, void retention, retry no renumbering.
- Draft/item atomic replacement and duplication with no inherited number/payment.
- Reservation, finalisation and void races, renderer failure outside DB, failure during commit, late renderer after void/reversal, original bytes/hash and immutable payload.
- Payment exact full allocation, standalone, multi-period, duplicate review and stale duplicate acknowledgement, receipt retry after payment commit, reversal date bounds and dependency restrictions, pending-receipt void, issued original preservation.
- Recurring reconciliation pagination/paused gaps, price/early materialisation races, cursor correctness and no duplicate starts.
- Rollback on injected failure at meaningful intermediate write steps in reservation, finalisation, payment, reversal, reconciliation and draft writes; assert all affected stores, counters, pointers, audit and ledger revision remain consistent. Test quota-like failure and unavailable storage; label simulation as simulation, not a measured browser quota failure.
- Lost response/retry after commit, same-key different payload, concurrent same-key and reopening.
- Version upgrade success/failure, stale connection closure and blocked upgrade without destructive reset.
- Blob round trip and metadata-only query contract; actual original bytes and digest, not merely object existence.

Add a repeatable adapter test command and coverage reporting for new application/infrastructure code, with sensible targets (aim >=90% lines and >=85% branches for financial write paths; justify gaps, do not game exclusions). Preserve domain coverage quality. Full coverage does not replace independent invariant tests. Keep test artifacts ignored.

## 16. Real browser verification

Add a small test-only Playwright harness using actual IndexedDB and real Dexie adapter code, served from an isolated local test origin or test-only build entry. It must not be a shipped production route, expose debug hooks in production, or include test harness/fixtures in the normal app bundle. Keep setup cross-platform and deterministic. Use independent tabs in the same browser context/origin and at least two live connections; do not merely mock IndexedDB in Chromium.

Verify actual durable reload/reopen and Blob byte round trip, competing number allocation, competing settlement/receipt reservation, stale-write handling, and versionchange/blocked-upgrade behaviour where supported. Test at least one genuine rollback/abort scenario. Use meaningful persisted-state assertions and explicit synchronisation instead of sleeps. Preserve all 8 existing shell E2E tests. Run Chromium locally; Firefox/WebKit/full minimum-browser matrix remains later QA. Document harness command, cleanup, actual test counts and any genuine environment blockers.

## 17. Performance and privacy

The current shell should be visually/functionally unchanged. Avoid eagerly importing storage/domain code into the shipped shell before needed. Ensure test harness, fake-indexeddb, test fixtures and schema/test strings do not affect production output. Compare against Implementation 04 reported baseline: JS 347.37 kB (112.41 gzip), CSS 16.91 kB (4.44 gzip), font 48.25 kB; report actual hashes/sizes and justify changes.

Prefer indexed bounded queries, short transactions, bounded batch size and binary separation; no premature caching. Report a small repeatable local adapter measurement if useful, but do not claim final app performance metrics. Keep private data out of URLs, console logs, telemetry, commits, screenshots and generated artifacts. Use no third-party runtime requests. Preserve local-only privacy and explain storage is not encrypted access control or a backup. Review dependency notices/advisories and audit results.

## 18. Documentation and deferred work

Update README milestone status and development commands. Add a concise local database guide or ADR covering physical stores/indexes, versions, decoders, operation contracts, snapshot and Blob model, sequence/exhaustion, operation idempotency, transaction scope/generation/revision, duplicate acknowledgement, recurring cursor, failure recovery, storage lifecycle and future Supabase mapping. Link from README. Update database-design.md or architecture only for concrete implementation mappings or necessary clarifications; preserve approved financial semantics. Record remaining backup/import/restore and version-migration gates, and integration milestones.

Explicit exclusions: new financial UI, business/customer management screens, invoice editor/preview, actual PDF generation, file download UI, automatic payments/receipts, dashboard/reporting projections, full backup export/import/restore or legacy migration, cloud/Supabase/auth, email/reminders, gateways, FX, taxes, hosted CI, deployment or software licence selection. No modification of original PDF reference, legacy archive, prior branches or global AGENTS.md.

Implement the transactional contracts required by this milestone, not complete future application use cases or screens. Where a later feature needs a richer contract, document that boundary and ensure no unsafe writable escape hatch substitutes for the missing operation.

## 19. Verification and acceptance

Run and report actual results:
1. Dependency installation, clean npm ci, lockfile and compatibility review.
2. npm run check (format/lint/all unit+integration tests/strict typecheck/build).
3. npm run test:domain:coverage and domain regression verification, plus adapter tests/coverage.
4. Existing npm run test:e2e and real IndexedDB Chromium harness; document any separate command.
5. Full and production npm audit; explain findings and mitigations without forced breaking upgrades.
6. Development server and production preview, bundle sizes/hashes and test-harness isolation.
7. Documentation links, git diff --check, staged privacy and architecture boundary review.
8. Main, archive, prior specifications and numerical PDF reference unchanged.

Acceptance: explicit stable schema and runtime decoders; business-scoped durable operations; exact domain invariants; atomic rollback, concurrent correctness, idempotency, immutable snapshots/bytes and no number reuse; tested generation/revision and version lifecycle; successful local verification including actual browser IndexedDB evidence; no premature UI/renderer/cloud/backup features; clean published branch. Report any incomplete contract or financially material defect as a blocker. If a required test genuinely cannot run, report the actual reason and do not label it passed.

## 20. Git and final report

Continue on `implementation/05-local-database`. Commit with:

`feat: implement transactional local financial database`

Push only this branch; verify remote commit/tree match and clean working tree. If Git authentication fails, report the exact sanitised error and use an authorised publishing alternative only if available. No merge, main push, force-push, branch deletion, hosted workflows or deployment.

Final report: repository/branch/base/final SHA/message; schema version, logical/physical stores and indexes; dependency choices; runtime schema/port and adapter structure; every implemented operation and transaction scope; sequence, idempotency, revision/generation, snapshot/Blob and recurring cursor decisions; concurrency and rollback evidence; unit/domain/adapter/browser counts, coverage and actual verification results; bundle sizes/hash comparison; audit findings; changed files; assumptions, deferred work, limitations, unexecuted checks and blockers; GitHub publication verification. Distinguish fake IndexedDB simulations from actual browser results. Leave the branch for independent review before any merge.
