# Implementation 06 — Business Settings, Customers and Services

## 1. Objective and baseline

Act as a senior frontend and TypeScript engineer specialising in accessible financial productivity software, local-first applications and reliable form workflows.

Connect the approved application shell, financial domain and IndexedDB ledger to functional business setup, settings, customers and service catalogue screens. Preserve the minimal visual design and the existing financial invariants. This is the first milestone that permits real user-entered business data in the running application; no real user records may be committed.

- Repository: `black-panther-is-mpondo/invoice-generator`
- Base: `main` at `1acbda4e9dcf09ff0ed5c42df5fb5a4608b2122c`
- Existing branch: `implementation/06-business-settings-and-customers`
- Archive: `archive/python-legacy` at `922fa04cfc0a54808ad189cf93f79aa23840dd91`
- Numerical PDF reference blob: `d11b97ccd00cb3c84dacbeab65cf44bde0d1706f`

Verify repository, remote, branch, working tree, expected main and archive. Read global and repository AGENTS.md. Fetch latest refs. Continue on the existing implementation branch, whose initial commit is this specification. Preserve user changes and history. Do not recreate/reset the branch or modify previous implementation branches.

## 2. Authoritative requirements

Read [product scope](../product-scope.md), [design system](../design-system.md), [architecture](../architecture.md), [financial rules](../financial-rules.md), [financial domain guide](../financial-domain.md), [database design](../database-design.md), [local database guide](../local-database.md), [testing strategy](../testing-strategy.md), [roadmap](../implementation-roadmap.md), README and AGENTS.md. Inspect the actual shell, appearance provider, current LedgerPort, adapters and tests. Preserve the Implementation 05 correction: invoice reservation requires the reviewed values and revisions. Do not alter financial rules or existing immutable payloads.

## 3. Architecture and dependencies

Use the existing React/TypeScript/Vite/React Router/Tailwind/shadcn-compatible component foundation. Introduce React Hook Form if justified for real form editing; select and pin a current stable compatible version and a compatible resolver if used. Reuse Zod, Decimal.js and Dexie already installed. Inspect actual npm registry/official documentation and compatibility. No broad package upgrades, forced peer resolution, new global state framework, remote data client, PDF engine or database replacement.

Presentation consumes application use cases and LedgerPort, never raw Dexie tables. Infrastructure owns transactions and row decoding. Add small application-level view models, validated form contracts and query ports only as required. Share domain parsers for dates/currencies/amounts and avoid duplicate financial calculations. Provide injectable dependencies for testing. Preserve strict TypeScript and import boundaries. Reuse existing design tokens, icons, layout and appearance primitives; introduce only actually used inputs/buttons/dialogs/form errors/table components. Do not install an entire UI catalogue.

## 4. Local ledger composition and lifecycle

Create one appropriately managed ledger instance at the app composition boundary, opening the existing stable database name, not a per-page database. Read context without creating records. Handle loading, no active business, configured business, unavailable/blocked storage, corrupt record, failed upgrade and reload-required states explicitly. Keep the shell navigable where safe; never display a failed open as an empty ledger. Do not create fictional data or silently reset/delete storage. Handle React StrictMode, concurrent opens, unmount and versionchange without closing a live consumer or leaking connections.

Offer explicit business setup on first use, with a clear link to Settings from Customers and other sections when necessary. No mandatory registration/login or cloud setup. Bootstrap only after user confirmation; require valid name and IANA timezone. Suggest the browser-detected IANA timezone if supported, with user ability to change it, never infer currency from timezone. Seed ZAR, en-ZA, two calendar days, system appearance through the approved contract. Preserve existing ledger if another tab bootstraps first; explain that an existing business was found rather than claiming a different profile was saved.

Keep all financial data in IndexedDB. Never store forms, customer details or banking information in localStorage, sessionStorage, route parameters beyond opaque IDs, logs or telemetry. Provide a safe refresh/reload mechanism after commits from another tab, using notifications or Dexie observation behind an appropriate boundary. Correctness remains in transactions; notifications are not locks. Do not replace dirty edits automatically when another tab writes.

## 5. Settings layout

Keep six primary navigation sections unchanged: Overview, Invoices, Receipts, Recurring, Customers, Settings. Services belong to Settings, not a seventh navigation item. Use a compact Settings landing page and clearly labelled sections or nested routes for business profile, banking, document preferences, numbering, services, appearance and local storage. Choose the smallest navigational structure that remains usable on mobile. Preserve direct hash links, browser history and unknown-route recovery. No empty decorative cards, fake financial totals, notification bells or extra account menus.

Use the approved neutral light/dark design, local Inter, 14–16 px body scale, consistent labels and 40 px controls, generous but practical spacing, and restrained status colours. Show a useful loading/empty/error state with a real next action. Settings should work at 320 CSS px and 200% zoom.

## 6. Business profile and banking

Implement first-time setup and editing of business name, descriptor, optional email, phone, address, and IANA timezone using the existing business contract. Keep optional fields genuinely optional; trim whitespace and map blank optional values to undefined. Validate email if supplied without overrestricting valid international contact formats. Phone numbers are strings, not numbers. Accept international addresses and banking information without assuming South African-only formats.

The existing banking field is free-form text. Present a labelled multiline field with concise guidance for including bank name, account holder, account number and any applicable branch or routing information. Do not invent mandatory jurisdiction-specific fields or validate international account numbers as if all countries share one format. Do not expose bank information outside the business profile/document flow. No bank connection, verification or payment action.

Use expected revision, business generation and a stable operation ID for each submitted mutation. Show success only after commit. If stale, offer reload/review rather than overwriting newer changes. Preserve dirty edits on failed writes and prevent duplicate submission. Separate form groups only if their save semantics are clear; avoid using stale values from a second form to overwrite unrelated profile fields.

## 7. Logo

Support upload, preview, replace and remove of the current business logo. Existing adapter supports replacement; implement a narrow remove-current-logo-pointer operation with revision/generation/idempotency/audit semantics if required. Removal must not delete any original logo asset referenced by historical documents or payment snapshots. Do not mutate prior blobs or historical payloads.

Use PNG/JPEG/WebP only; enforce the existing 4 MiB, 4096 px per edge and eight-megapixel constraints, MIME and signature validation. Before saving, perform an actual browser image decode to reject corrupt/unreadable rasters, not only header checks; keep size bounds before decode and preserve original bytes unless explicitly justified. Explain constraints near the control. Reject unsupported types including SVG and HTML. Use controlled object URLs with cleanup when replaced/unmounted. Keep logo aspect ratio and avoid clipping. A failed upload leaves the existing logo intact. Reload must retrieve the stored original through scoped port, including digest validation. Do not render private data in a URL or export it to a service.

## 8. Document preferences and numbering

Implement default currency selection from the bundled approved catalogue and configurable display locale. Show currency code and clear name where authoritative metadata supports it; do not fabricate unsupported currencies. Use exact decimal strings and the existing currency scale; no FX. Set nonnegative integer payment-term days, with initial default 2, using approved date limits. Configure optional default notes, terms line and footer. Changes affect applicable new/unreserved documents only, never already frozen payloads. Do not introduce VAT or tax configuration.

Show invoice and receipt numbering separately for a selected civil year (default business-local current year). Show configured floor, next available number and exhausted state, with a clearly labelled illustrative identifier pattern using fictional customer name. Existing sequence port supports upward-only floors; enforce safe integers, no reset/backward movement, no reuse after void/cancellation. Clearly distinguish raising the configured floor from the actual next available value; don't imply a lower-than-current-next floor will roll the counter back. Require explicit confirmation before raising a floor, refresh on conflict, and accurately show committed state. Preview is read-only and must not consume numbers. Do not add arbitrary custom prefixes or alternative numbering schemes.

## 9. Appearance preference reconciliation

Preserve working light/dark/system control in header and Settings, no competing authorities. Before business bootstrap, retain current interface-only preference behaviour. Once ledger exists, define and document a single authoritative persisted appearance preference. Proposed approach: existing explicit interface preference becomes initial ledger appearance during setup through a validated idempotent write (or an atomic optional bootstrap preference extension preserving system as default); if opening an already configured ledger, saved ledger preference wins. Existing nonfinancial localStorage appearance key may serve solely as a pre-render cache synchronized to successful persisted preference, never an independent source of truth after configuration. Sidebar remains interface-only.

Handle system colour changes, blocked localStorage, reload, cross-tab settings updates, rapid preference changes and failed writes without stale profile overwrite or misleading success. Avoid theme flashing where practical; document unavoidable bootstrap transition. Preserve existing keyboard semantics and shell tests. PDF appearance remains independent. Do not introduce a new settings write merely from resolving system dark/light.

## 10. Customers

Implement business-scoped customer list and search, add, detail, edit and archive. Use the existing profile fields and stable UUIDs. Customer names need not be unique. Support active and archived filtering; archived profiles remain retrievable and clearly labelled. Archive via explicit confirmation explaining that historical records are preserved and new obligations are restricted according to approved adapter rules. No hard deletion, silent merge or invented restore/unarchive capability. Do not silently archive an unsaved form.

Implement necessary paginated list/search ports with stable sorting and tie-breakers; use IndexedDB indexes and bounded queries, normalized name search, and documented prefix or substring semantics. Do not load the entire ledger on every keypress; handle stale async results, empty searches and pagination boundaries. Show contact details, useful primary action, row actions accessible by keyboard. Preserve list filters when appropriate. On mobile use readable responsive list/table layout with primary information and actions visible.

Customer detail may show existing linked record metadata/history only through real scoped query results. No fabricated balances, zero financial totals, fake transaction lists or nonfunctional invoice/recurring buttons. Full financial history navigation and balances are integrated in the owning feature milestones; document remaining work. Verify archive/edit does not remove linked existing obligations or mutate frozen invoice/receipt snapshots using fictional integration fixtures.

## 11. Reusable services

Implement service catalogue under Settings with searchable/paginated list, create, edit, archive and detail as needed. Name, description, unit price and currency use existing ServiceInput. Default currency from business preferences when creating, allow another supported currency. Validate editable rate through the domain; preserve up to six fractional places and allow valid nonnegative rates including zero. Do not round service unit prices to posted scale before invoice calculations. Show exact stored rate clearly with currency code and appropriate formatting; no binary floating-point conversion for monetary display or input. Use a text/decimal input mode to retain exact values.

Archive confirms preservation of history and prevents new references as already specified. Duplicate names are valid. Existing invoices and line snapshots remain unchanged when service details or price change. Add bounded business-scoped list/search adapters using existing indexes or justified schema extension; avoid gratuitous new schema version. Future invoice editor uses these same queries.

## 12. Storage information and error recovery

In Settings explain local-only storage: current browser/profile/origin, private browsing, user clearing/eviction/device loss, absence of application-level encryption and need for backups. Use existing storage-capability helpers to show supported estimate/usage and persistence status, offer explicit user-initiated persistence request. Distinguish unavailable, approximate and denied outcomes. Browser estimate is not necessarily exact app database size. Do not request persistence automatically. No reset database button, no backup/import/restore implementation or false promise of data safety. Clearly state backup/restore is not yet available until Implementation 13; do not encourage using this development build as the sole copy of live financial records.

Translate typed ledger errors into useful messages with safe context: validation, stale revision/generation, duplicate/conflict, corrupt records, quota, unavailable storage, blocked upgrade/reload. Retain draft form input in memory when possible; do not swallow failures or log record contents. For uncertain responses retain the exact submitted request/operation ID in memory for retry, distinguish retry from changed form submission, and never automatically retry a materially changed request. Prevent outdated responses from overwriting current form state.

## 13. Query and mutation contracts

Add only necessary LedgerPort extensions for bounded customer/service lists, logo removal, appearance bootstrap/update and metadata access. Reuse existing transactions and decoders. No generic unrestricted writable repository or raw table access in React. For new writes, maintain generation/revision checks, idempotency, audit, atomic ledger revision and scoped references; verify no-op semantics. Keep schema version 1 unless a physical index or shape change is genuinely necessary. If migration required, provide sequential non-destructive upgrade, stale-tab handling and versioned tests. Preserve existing records and operation result replay. Do not modify issued snapshots, sequence history or payment semantics.

For list/search contracts specify cursor shape, sort order, filter semantics, stable key ties and max page sizes. Include archived records only when requested. Validate scope and all returned records. Avoid expensive Blob reads in list paths. Test page boundaries and equal names/keys, archived filtering, out-of-scope records and race refresh. Do not weaken existing financial validation to simplify UI.

## 14. Accessibility and responsiveness

Use shared page/header patterns, labelled native controls, semantic tables and forms, associated error text, live status, visible focus, keyboard-accessible dialog actions, correct Escape/focus restoration and disabled/loading semantics. Preserve skip-to-content, navigation current indicator and light/dark contrast. Ensure keyboard workflow for setup, edits, search, archive, logo and sequence floor. Respect reduced motion. Check desktop, tablet, mobile 320 and 390 CSS px and 200% browser zoom. No horizontal page overflow or hidden critical actions. Ensure text can wrap for long names and international fields. Consider unsaved-changes handling on route changes and browser unload; implement only reliable router-compatible behaviour and document limits. Do not claim unsupported navigation blocking.

## 15. Testing

Baseline: 418 Vitest tests (369 domain, 40 fake IndexedDB adapter, 9 shell component), 4 real IndexedDB Chromium and 8 shell Chromium; domain coverage 100% lines/branches, adapter overall 93.24% lines/86.63% branches, financial write 92.95% lines/85.93% branches, as reported. Preserve existing regression quality. Update shell assumptions only as necessary for actual functional pages; retain static subpath, keyboard, appearance, same-origin assets and narrow screen coverage.

Add tests for:
- No automatic business creation; setup defaults, concurrent bootstrap, reload persistence, storage denial/blocked/reload states.
- Business/profile/preferences edit, optional blank fields, international values, stale writes and uncertain-response retry, failed write preserving form and prior record.
- Appearance reconciliation for unconfigured/existing ledger, local cache unavailable, rapid edits, system preference and cross-tab changes.
- Logo type/size/dimension/decode validation, failure preserving prior logo, replace/remove retaining originals and immutable snapshots; object URL cleanup.
- Currency precision and exact service rate entry/display; invalid exponent/negative/range cases; default changes not altering history.
- Sequence floor confirmation, independent year/kind, monotonicity, exhaustion, no allocation on preview or failed update.
- Customer/service search, duplicate names, pagination/tie-breakers, archived visibility, edits, invalid values, stale revisions and historical linkage.
- Keyboard, mobile and desktop usability, no private data in logs/URLs/storage outside ledger.

Use Testing Library for user-facing form interactions and isolated fake IndexedDB adapter tests for new ports. Add real Chromium end-to-end workflows on the actual application with fictional inputs: configure business, save/reload preferences, create/search/edit/archive customer and service, logo lifecycle, floor settings, and cross-tab stale edit. Use isolated browser contexts and test data; never populate actual user ledger. Verify route reload under production subpath. Keep existing dedicated real IndexedDB harness. No test-only routes/debug globals in production. Run meaningful tests rather than chasing arbitrary coverage; preserve domain and financial-write targets, report new module coverage and gaps. Prefer stable roles and explicit conditions over sleeps.

## 16. Performance and privacy

Baseline app assets from Implementation 05: JS 347.37 kB (112.41 gzip), CSS 16.91 kB (4.44 gzip), Inter 48.25 kB. Connecting storage and forms will legitimately change bundle size; report actual initial and lazy chunk sizes, gzip, material dependencies, and load strategy. Lazy-load feature routes and heavy components where useful; avoid loading all financial adapters and pages up front unnecessarily, but do not sacrifice correct lifecycle or introduce fake shell loading. No PDF or reporting dependencies. Keep all runtime assets same-origin. No third-party fonts, analytics, personal record telemetry or remote requests. Verify production excludes test fixtures/harnesses. Never commit real business/customer/banking/logo data or generated artifacts. Use fictional examples and screenshots only.

## 17. Documentation and exclusions

Update README to explain real local setup, settings, customers/services, local storage limitations, test/review commands and that backup/restore is pending. Update design-system and local-database documentation for actual new decisions/contracts and appearance authority. Preserve approved scope and rules; document assumptions, migration choices and deferred functionality. Retain this specification.

Exclude invoice editor/issuance UI, actual PDF rendering/download, payment and receipt UI, staged/recurring management, financial reporting, full backup/export/import/restore, authentication, cloud/Supabase, email/reminders, payment gateway, VAT, licensing, hosted CI and deployment. Do not add fake completed screens or alter the PDF specification. The existing placeholder sections stay minimal, with helpful setup guidance only.

## 18. Verification and visual acceptance

Run:
1. Dependency install/clean npm ci if lockfile changes; compatibility and full/production npm audits.
2. npm run check.
3. npm run test:domain:coverage, npm run test:ledger:coverage.
4. npm run test:ledger:browser, npm run test:e2e including new application flows.
5. Dev and production-preview checks, responsive/keyboard/theme validation, bundle inspection and actual asset measurements.
6. Documentation links, architecture boundaries, git diff --check, staged privacy and protected refs/spec verification.

Record actual counts and results, failures and skips; do not claim unexecuted tests passed. Capture ignored local screenshots of setup, business settings, numbering/document preferences, customers list/detail, service catalogue and representative mobile/dark screens with fictional data. Provide exact paths and local review URL. User visual acceptance and independent technical review precede merge. Do not use actual business data in automated screenshots.

## 19. Git and report

Continue on `implementation/06-business-settings-and-customers`. Commit with:

`feat: implement business settings and customer service management`

Push this branch only, verify local and published commit/tree match and working tree clean. Report exact sanitised authentication failures if any; use authorised alternative publishing only if available. No merge/main push, force-push, branch deletion, hosted workflow or deployment.

Final report: repository/branch/base/final SHA/message, implemented screens/routes and behaviour, setup/lifecycle and appearance authority, port/schema changes and migration evidence if relevant, dependencies, error/retry and concurrency decisions, tests/coverage/audits, browser evidence, bundle sizes/chunks, screenshots and local review instructions, files changed, assumptions, limits, deferred items and blockers. Distinguish actual verification from proposed behaviour. Leave the branch for independent review and user visual acceptance.
