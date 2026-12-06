# Architecture

Use a modular monolith with one browser application and one financial database. Organise by business capability where helpful. Use explicit use cases for drafts, invoice issuance, payment confirmation, receipt issuance, staged projects, recurring reconciliation, reporting, and backup. A composition root connects the UI, use cases and local adapters.

| Layer | Responsibilities and dependencies |
| --- | --- |
| Presentation | Routes, navigation, forms, previews, feedback and keyboard interactions. Calls use cases and read models. Holds transient UI state and form edits. |
| Application | Orchestrates commands and queries, owns request contracts, clock and repository boundaries, coordinates rendering and persistence, and exposes errors appropriate to the user. Imports domain rules. |
| Domain | Owns decimal arithmetic, currency scales, obligations, schedules, numbering conventions, transitions and invariants. Accepts values and explicit dates. Has no dependencies on React, browser APIs, storage, Supabase or PDF libraries. |
| Infrastructure | Dexie transactions and queries, PDF rendering, binary assets, backup I/O, browser time-zone conversion and file handling. Implements application ports. Version-specific persistence and file schemas stay at this boundary. |

Define interfaces for operations such as saving a draft at an expected revision, reconciling a plan, reserving/finalising issuance, confirming or reversing a complete payment, and restoring a validated ledger. Each write operation owns reads and invariant checks inside its transaction. Queries read business-scoped data through dedicated projections for lists, details and reports. React and PDF code consume domain-calculated values. Preview requests are read-only and stale results are discarded. See [database design](database-design.md) for the transaction map.

## Technology responsibilities

| Technology | Purpose and boundary |
| --- | --- |
| React, React Router | Compose the UI and maintain accessible, linkable screens. Hosting determines the eventual browser-history fallback or hash routing configuration. |
| Strict TypeScript, Zod | Enforce compile-time contracts and validate untrusted forms, storage and imports at runtime. Domain invariants run for every write path. |
| Vite, npm | Local development, reproducible installation from a committed lockfile and static build output. Select supported dependency versions during application foundation. |
| Tailwind CSS, shadcn/ui, Lucide React, Inter | Shared design tokens, accessible components, consistent icons and app typography. Use accessible names for icon controls and keep fonts local. |
| React Hook Form | Manage dynamic form inputs and field errors. Submit exact decimal strings and use domain calculations to render totals. |
| Decimal.js, UTC calendar operations | Exact decimal operations with a bounded precision context and date arithmetic on validated civil dates. Keep decimal validation and billing calendar semantics in the domain. See the [financial domain guide](financial-domain.md). |
| IndexedDB through Dexie | Local transactional storage, compound indexes, upgrades and binary blobs. Own transaction lifetimes and translate persistence faults. |
| jsPDF and AutoTable, Source Sans 3 | Candidate document composition and table pagination with embedded fonts. Remain behind a renderer boundary and pass the [PDF gate](pdf-specification.md) before selection. |
| Vitest, Testing Library, Playwright | Domain and adapter checks, user-facing component behaviour, and browser workflows including cross-tab races. |
| ESLint, Prettier, GitHub Actions | Source quality and consistent formatting. Add hosted verification only during an authorised milestone. |
| Supabase | Future PostgreSQL, access control and private storage. Keep local operation semantics transport-independent. |

## Durable local operations and privacy

Use same-origin Dexie transactions over all affected object stores. Re-read state, expected revisions, uniqueness constraints and idempotency inside the write transaction. An overlapping writer sees the committed state and must reload or receive the existing outcome. Cross-tab refresh signals improve feedback, while transaction scopes and unique indexes enforce correctness. Handle database version changes by closing stale connections and prompting reload. Keep rendering, hashing, file reads and other unrelated awaits outside write transactions. Publish success only after the transaction completes. [Dexie transaction guidance](https://dexie.org/docs/Dexie/Dexie.transaction())

Store issued PDFs and business logos as local binary assets. Keep a stable production origin, since origin changes, browser profiles and other devices have independent ledgers. Request durable storage where available and show capacity and backup information when supported. User deletion, private browsing, quota, eviction and device failure can cause loss. A persistent storage grant cannot replace backups. An aborted write leaves prior records intact. Explain local-only privacy in Settings. Data is accessible to code executing on the same origin and to people with access to an unlocked browser profile. [Browser storage quotas and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)

Serve bundled assets from the app origin. Keep financial data out of telemetry, URLs, debug logs, and third-party requests. Render imported strings as data, validate raster logo type, size and pixel bounds, revoke object URLs when finished, and avoid embedding untrusted active content in preview. Backup files and manual downloads can contain private data. See [backup and validation](database-design.md).

## Static hosting and future backend

A static host serves compiled assets. GitHub Pages offers a possible terms-compliant noncommercial demonstration using fictional records, with no writable server-side database. Evaluate commercial production hosting separately before release. [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)

Future Supabase adoption adds Auth, business ownership and memberships, PostgreSQL constraints and row-level security, and private document buckets with authorised downloads. Derive business access from membership on every operation. Use trusted server-side transactions for sequences, allocations, reversals, audits and idempotency. Stage private object uploads separately and publish document availability only after ownership, digest and state are verified, with cleanup for orphaned staging blobs. A future scheduled generation process must reuse the same idempotent period and issuance operations. Version 1.0 reconciles only in the foreground. [Supabase row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security) · [Supabase storage access control](https://supabase.com/docs/guides/storage/security/access-control)

Move a ledger using a validated export into an explicitly selected business. Preserve UUIDs, exact values, sequence high-water marks, audit events, statuses and original file hashes. Compare counts and single-currency control totals by business, verify sample and aggregate hashes, and cut writes over once after a successful trial import. Avoid simultaneous writes to an independent local and cloud ledger. The application and domain contracts remain reusable. Server-side enforcement must be implemented and tested during that future work.
