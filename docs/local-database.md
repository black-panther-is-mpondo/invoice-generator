# Local database

The local ledger implements the [application port](../src/application/ledger.ts). The asynchronously loaded [workspace adapter](../src/infrastructure/ledger/workspace.ts) opens one managed connection at the application composition boundary and shares its implementation with the [full ledger factory](../src/infrastructure/ledger/index.ts). The invoice adapter loads on demand over that same connection. Implementation 07 retains V2. A read of the current business does not bootstrap it. The UI distinguishes loading, an empty ledger and failures, and exposes retry or reload where appropriate. [Invoice read models and query semantics](invoice-management.md)

Dexie 4.4.7 provides IndexedDB transactions and upgrades. Zod 4.6.7 provides strict runtime decoding. fake-indexeddb 6.2.9 is a Node-only integration test dependency and supports Node 18 and later. All three are pinned under the existing Node 24, npm 11 and strict peer policy. Dexie and fake-indexeddb use Apache-2.0. Zod uses MIT. [Dexie registry](https://www.npmjs.com/package/dexie/v/4.4.7) · [Zod documentation](https://zod.dev/) · [fake-indexeddb registry](https://www.npmjs.com/package/fake-indexeddb/v/6.2.9)

## Lifecycle and record layout

The database name is `invoice-generator-local-ledger`. Dexie schema version 2 corresponds to native IndexedDB version 20. The active business is selected by the sparse, unique `activeKey` value `active`. Bootstrap atomically creates that business, settings and its audit event on explicit confirmation. Initial preferences are ZAR, `en-ZA`, two calendar days and system appearance unless the user already chose an interface appearance. An optional bootstrap operation UUID permits exact replay using the audit digest. A competing setup selects the existing business and reports that outcome.

Each store uses an application-generated UUID primary key named `id`. Every other record belongs to a business through `businessId`. Fields are camelCase, and compound keys may include `currency.code` and `currency.scale`. The table below lists secondary indexes. A ★ denotes uniqueness. A missing component leaves a row out of the relevant sparse index.

| Store | Secondary indexes |
| --- | --- |
| `businesses` | `activeKey` ★ |
| `customers` | business/search name, business/update instant, business/visibility/search name/ID |
| `services` | business/name, business/visibility/search name/ID |
| `projects` | business/customer, business/state |
| `recurring_plans` | business/state, business/customer |
| `billing_periods` | plan/start ★, plan/grid index ★, business/customer, business/currency/due, business/currency/start |
| `invoices` | business/issue, business/currency/due, business/customer, business/state/update instant, project/stage, project/ID, period ID, live stage or period key ★ |
| `invoice_items` | invoice/position ★ |
| `payments` | business/operation ★, original payment ID on reversal ★, business/currency/effective date, business/customer, business/normalised reference, business/customer/currency/scale/amount/effective date |
| `payment_allocations` | payment/target kind/target ID ★, target kind/target ID, reversed allocation ID ★, live target key ★ |
| `receipts` | payment ★, document ★, business/receipt date, business/customer |
| `documents` | owner kind and ID key ★, business/folded identifier ★, business/kind/year/sequence ★, business/state, business/state/ID |
| `document_sequences` | business/kind/year ★ |
| `audit_events` | business/instant, subject kind/ID/instant, business/operation, business/operation/phase ★ |
| `settings` | business ★ |
| `document_blobs` | Separate bytes keyed by document ID |
| `operation_results` | business/operation/phase ★ |

Document owner keys are `invoice:<uuid>` or `receipt:<uuid>`. Assets omit numbering and owner keys. A pending or issued staged invoice uses `stage:<projectId>:<stage>`. A pending or issued period invoice uses `period:<periodId>`. Live allocations use the target kind and UUID. Reversal removes the original allocation's live index key and clears the obligation's pointer. Both signed entries and their references remain. Names may repeat. Metadata queries follow indexed pages capped at 100 and exclude binary values. Logo reference checks during snapshot creation use an existence check on the binary primary key.

Zod decodes strict storage shapes and untrusted command envelopes. Domain parsers and calculations restore branded currencies and schedules from plain records and check amounts, dates, stages, transitions and full settlement. Cross-record checks follow the current scope, currency, state and pointer relationships inside the transaction. Display names accept up to the domain limit of 65,536 UTF-16 code units. General free text and filenames accept up to 4,096. Monetary and line count limits follow the domain. The duplicate review set supports up to 500 candidates per command and fails explicitly above that limit.

The V1 → V2 upgrade retains the existing stores and indexes and builds two compound directory indexes. It backfills normalized search names and active/archived visibility on profile rows within the upgrade transaction. It leaves row and renderer payload versions, revisions, audit events and operation results intact. The schema guard verifies the V1 declarations before upgrading. Fake IndexedDB and real Chromium fixtures cover backfill and stale V1 connections.

`listCustomers` and `listServices` query one active business and one visibility at a time. Visibility defaults to active. Search uses NFKC, trimming and lowercase normalization with prefix matching. Results sort by IndexedDB string order of normalized name, then UUID. Cursors carry the last returned `{ nameKey, id }` and are exclusive. Reuse a cursor with the same search and visibility. The default maximum returned per request is 25, and the caller may specify 1–100. The adapter reads one extra row to determine whether a next page exists. It scopes and decodes rows and avoids binary stores. A cross-tab commit resets page cursors because separate queries are current reads.

## Transactions and retries

All writes share the settings, business, operation-result and audit scope. The table lists additional participating stores, grouped by use. Each mutation re-reads its generation and, for editable or asynchronous state, the supplied record revision. All operation writes commit together before the caller receives success. Successful financial changes advance the ledger revision once. Read-only recovery or no-work reconciliation can register a retry outcome without a financial revision or audit change.

| Port operations | Additional transaction participation |
| --- | --- |
| Bootstrap | Business, settings and initial audit |
| Update business or settings | The corresponding scoped profile or preference record |
| Update appearance | The saved appearance and settings revision |
| Replace logo | Asset metadata and bytes alongside the business pointer |
| Remove current logo | Business logo pointer. Original asset records stay available. |
| Save/archive customer or service | The corresponding editable record |
| Save or duplicate draft | Invoice, ordered items, customer and service references, project, plan or period dependencies, and linked metadata and allocations |
| Create project or plan | Customer and the new frozen project terms or initial schedule |
| Reconcile; change plan state or price | Customer, plan, cached cursor and relevant materialised periods |
| Set numbering floor | Sequence in the requested kind and year |
| Reserve invoice | Draft, items, customer, associated services, stage or period graph, logo metadata and availability, live allocations, sequence and document metadata |
| Reserve receipt | Original payment, complete allocations and linked obligations, customer, prior receipt and reservation, and receipt sequence |
| Finalise | Pending metadata, owner and applicable graph, receipt payment if applicable, original bytes, and issued state |
| Void or cancel invoice | Invoice, metadata and live project or period graph, including settlement checks |
| Cancel period | Period, plan, associated invoice and settlement |
| Confirm or reverse payment | Customer, full targets and dependencies, payment and allocation history, duplicate candidate indexes, immutable receipt inputs or linked receipt/metadata, and live pointers |

A client generates an operation UUID once and reuses it after an uncertain response. Business, operation UUID and phase identify a committed result. A generation mismatch is rejected before looking up outcomes. Same-phase input uses key-sorted JSON, omitted undefined fields, preserved array order and exact textual decimal representation. Keep the same strings and order on retry. SHA-256 is computed with Web Crypto outside the transaction. Committed matching requests return stable references. Different input for an existing phase produces an idempotency mismatch. Operation receipts store references and a digest. Audit records typed subjects, dates, related IDs and correction reasons when supplied.

Record revisions protect profile and draft edits, finalisation, document and obligation cancellation, plan reconciliation and changes, and payment target confirmation. An explicitly selected payment period accepts its reviewed ID and revision, or a plan revision and an unmodified grid position for early materialisation. Receipt reservation and reversal use the immutable original payment identity and re-read the current dependencies. Issuance uses the pending document ID, revision and payload version. Finalisation returns the verified stored Blob after commit, including on a matching retry. An incompatible state or different bytes cannot replace it.

For invoice issuance, display the read-only `reviewInvoice` result and pass that review unchanged to `reserveInvoice` after confirmation. The review includes the draft revision, currency, exact line values and totals, effective due terms, and any stage, recurring period or applied settlement values. It records the settings revision when payment days are inherited, the project revision for a stage, and either the plan revision for a projected period or the period ID and revision for an existing obligation. Explicit payment terms and frozen period terms remain independent of default payment days. The review itself consumes no number and materialises no period.

Reservation recomputes these values and revisions from the transaction's current records before claiming a number or materialising a period. It also compares the displayed issuer and customer details, logo ID, banking, effective notes, terms, locale and footer with authoritative document content. On `stale_review` or a stale draft revision, obtain and show a fresh review for renewed confirmation. The submitted review participates in the idempotency digest. Exact retries of committed reservations recover their references, including matching legacy requests. New reservations require a complete review.

The adapter returns typed errors with safe context and a retryable flag. Storage failures leave the prior committed state available. For a duplicate payment, use the returned candidate IDs to review the separate transfer. For stale revision or generation, reload the current records before rebuilding a command. For an uncertain response, reuse the saved operation UUID and request. For a quota error, release storage outside the ledger or recover through a supported backup workflow.

Duplicate candidates are original confirmed payments, including entries with later compensation. Match the union of same-business normalised reference and exact customer/currency/scale/posted amount/received date. References use NFKC, trim, collapse whitespace to one space and lowercase. Candidate IDs are sorted and re-read under the write lock. All current candidate IDs must match the reviewed set before a different operation can confirm a separate transfer. An ordinary retry uses its operation result.

## Numbering, snapshots and recovery

Numbering follows the frozen document date. Each business/kind/year starts at 1. A configured floor can only rise, and the next value is the greater of the unclaimed next number and the floor. A committed reservation keeps its number, even when voided or cancelled. An abort releases an uncommitted claim. Claiming the last safe integer stores explicit exhaustion and omits the next value. A future restore must preserve the higher verified high-water mark, including voids and exhaustion. An older export alone cannot establish how many newer documents were issued.

A reservation freezes payload version 1 for renderer profile `a4-monochrome-v1`. It includes the parties, locale, logo version, exact lines and amounts, due terms and applicable stage or period context. Receipts use the payment confirmation snapshot and add their own date and number. Confirming a payment creates neither a receipt nor a document. Pending reservations can be listed and rendered again after reload. Rendering errors leave the reservation available. A reversal voids a pending receipt and preserves any issued original. An explicitly missing historical original can be displayed as unavailable once import is implemented.

The binary store holds one Blob per original document or logo. Metadata and bytes commit together, and original reads verify MIME, length and SHA-256. V1 PDF preparation checks declared MIME, a PDF signature and up to 32 MiB. Implementation 08 owns PDF structure and visual validation. Logo preparation accepts PNG, JPEG and WebP up to 4 MiB. It checks raster signatures and dimension headers, with a 4,096-pixel edge limit and an eight-megapixel limit. Browser uploads also decode the raster before committing. The ledger keeps the original bytes, and removing the current pointer preserves previously referenced originals. A future backup joins each binary record to metadata by document ID and retains exact bytes, type, length and digest. A future server adapter maps the operation to a trusted PostgreSQL transaction, uses partial unique indexes for sparse keys and publishes verified files from private storage.

## Recurring cursor and archived profiles

The recurring cursor is the first grid index not yet examined by reconciliation. A batch checks up to 100 positions through the current civil date, including skipped paused positions. It commits the cursor and any new periods together. Subsequent batches use a newly read plan revision. Explicit early materialisation leaves the cursor unchanged. Plan state changes require completed reconciliation through today under the prior state. A change cannot move effective eligibility into the already examined grid after a backwards clock or timezone change. Price changes use the first indexed materialised start in the affected interval up to the next price version. Existing obligations survive changes in eligibility and keep their frozen values.

Archived customers and services remain accessible through their IDs and historical documents. New drafts, projects, plans and standalone transfers require current customers. New draft service references require current services, and issuance can retain a draft's earlier service reference and exact lines. An archived customer can settle an existing obligation and access or reverse its payment and receipt. The active business has no archive command. Project cancellation and terms editing have no public port in this milestone, so project history cannot be erased or rewritten.

## Upgrade, storage and verification

Schema upgrades are forward-only and transactional. The adapter validates physical store and index declarations before Dexie can patch a same-version mismatch. A newer native version requires reloading into the matching app version. Open connections close on version change. A blocked upgrade returns a retryable error, and its queued upgrade is aborted if the blocker later closes. Close competing clients and reopen with the expected app version after a blocked upgrade. For a corrupt database, keep the original browser profile and origin available for recovery or a supported migration. Upcoming migrations with data changes require a tested backup and rollback route before release.

The browser origin, profile and device determine which ledger is available. Private browsing, quota, eviction, profile loss and user clearing can remove it. Storage capability helpers expose estimates and persistence status or allow a user-initiated request where supported. A grant does not replace backup. Browser storage is accessible to same-origin code and lacks application-level encryption or access control. The adapter requests no persistence automatically. Dexie observation and tab focus refresh the workspace context, while completed operations also refresh their views. Generation and expected revisions enforce correctness when refresh is delayed. Numbering confirmation supplies the observed sequence revision and uses an absent-sequence sentinel before the first floor is set. Known and uncertain write failures keep submitted values in memory. Exact retry uses the same request and operation UUID. Available drafts remain visible when a context refresh fails after the ledger has opened.

Implementation 13 owns export, import, validated restore, generation replacement, historical identifiers and missing-original recovery. Preserve original bytes and sequence high-water marks in those workflows. Implementation 14 owns the supported browser matrix and larger-ledger performance review.

`npm run test:ledger` runs isolated fake IndexedDB scenarios in Node. The fixture harness explicitly closes and deletes its databases. `npm run test:ledger:coverage` reports application and infrastructure coverage under `coverage/ledger`. `npm run test:ledger:browser` uses Chromium and a test-only Vite origin at `127.0.0.1:4175`. Each test gets a fresh browser context and isolated IndexedDB. Context disposal removes its fixture data. The production build excludes the harness. Use the regular shell suite separately with `npm run test:e2e`. Reservation review verification passed 40 Node adapter tests and four Chromium ledger tests.
