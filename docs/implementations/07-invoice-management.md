# Implementation 07 — Invoice Management

## 1. Objective and verified baseline

Act as a senior TypeScript and React engineer specialising in accessible financial software, exact calculations, local-first data and reliable document workflows.

Build the ordinary/ad hoc invoice journey: search and manage saved invoices, create/edit drafts, reuse customers and services, calculate and review financial values, preview, duplicate, cancel and recover pending issuance. Connect the existing domain and transactional ledger through narrow application contracts. Build and test the real reserve/render/finalise orchestration behind a renderer port, without shipping a dummy renderer or making placeholder PDFs into live financial obligations. Implementation 08 owns professional PDF composition and activation of new issuance in the normal UI.

- Repository: `black-panther-is-mpondo/invoice-generator`
- Verified main: `96ba9df1e83462167ce80f7717ad63fb63ab93c8`
- Existing branch: `implementation/07-invoice-management`
- Legacy archive: `922fa04cfc0a54808ad189cf93f79aa23840dd91`
- Numerical PDF reference blob: `d11b97ccd00cb3c84dacbeab65cf44bde0d1706f`

Read global and repository AGENTS.md. Verify repository, remote, working tree, base and fetched refs. Continue on the existing branch from verified main with this specification as its initial commit. Do not recreate/reset the branch, overwrite user edits, change previous branches or modify the archive. Report deviations.

## 2. Authoritative requirements

Read [product scope](../product-scope.md), [design system](../design-system.md), [architecture](../architecture.md), [financial rules](../financial-rules.md), [financial domain guide](../financial-domain.md), [database design](../database-design.md), [local database guide](../local-database.md), [PDF specification](../pdf-specification.md), [document issuance decision](../decisions/002-document-issuance.md), [testing strategy](../testing-strategy.md), [roadmap](../implementation-roadmap.md) and [Implementation 06](06-business-settings-and-customers.md). Inspect actual domain functions, existing workspace lifecycle, LedgerPort, draft/review/document operations, and regression tests.

The financial domain is the only calculation authority. Preserve exact decimal rules, immutable numbered snapshots, one business, business civil dates, atomic numbering, full settlement only, audit, revisions, generation and idempotent retries. Preserve Implementation 05 stale-review safeguards and Implementation 06 directory migration and theme authority. If specifications conflict, report and resolve only narrow implementation details consistent with approved rules. Do not silently introduce new financial policy.

## 3. Architecture, dependencies and one managed ledger

Use existing React/TypeScript/Vite/Tailwind, React Hook Form, Zod, Dexie and Decimal.js. Add no dependency without actual necessity, compatibility research, pinned version and justification. No PDF libraries, heavy grid, global state framework, cloud client or external renderer in this milestone.

Keep domain pure, application contracts and use cases independent of React/Dexie, infrastructure responsible for database and file adapters, presentation consuming ports. Extend WorkspaceLedger or introduce a lazy feature-specific capability over the same managed Operations/LedgerDatabase connection. Do not create a second competing production ledger for invoice pages. Retain startup isolation of unrelated payment/recurring/reporting code where practical; measure actual chunks. Handle lazy load failure and preserve open/close/versionchange semantics. Never expose raw tables to React. Keep exact calculation helpers, preview view models and orchestration shared with future staged/recurring features without building those features now.

## 4. Invoice navigation and list

Replace the Invoices placeholder with a functional list and hash-linkable routes for new draft, detail and draft editing. Preserve the six primary navigation sections, current indicator, static subpath reload, history/back/forward and unknown-route recovery. Use clear page headings and a primary New invoice action. Unconfigured businesses see existing setup guidance; loading and storage failures must not appear as empty data.

List real business-scoped records with customer name, document identifier when numbered, issue date, applicable due date, exact total and currency, lifecycle and settlement status. Drafts do not have invoice numbers; pending reservations do not represent issued obligations. Distinguish Draft, Pending PDF, Issued, Cancelled and Void, plus meaningful paid/open/overdue indications where validated from current ordinary obligations. Zero-total issued invoices show no amount due, not an artificial payment. If displaying existing staged/recurring records, use their true source and obligation state; never infer payment status of a recurring invoice from its own allocation pointer. Do not treat optional recurring invoice and period as separate debt. Full project/plan/payment interfaces remain later milestones.

Provide searchable customer names and identifiers, status/currency filters, issue date range and useful sorting (at least newest/oldest issue date, with stable unique tie-breaker). Include cancelled/void records through filters; do not silently hide history. Define search semantics (e.g. normalized name/identifier prefix), match frozen customer name/identifier for numbered records, current customer for draft; no case-sensitive surprises. A list query must search/filter the relevant whole result set, not just the currently displayed page. Provide bounded pagination with clear empty/no-match states. Keep filters during navigation within invoices; avoid private search values in URL. Use existing indexes where adequate. If compound index changes are needed, add a transactional sequential migration from V2, verify real V2 fixtures and preserve all old records/replay/bytes. Avoid gratuitous schema changes. Do not load Blob bytes, all line items or a whole ledger for every list render. If a query needs a bounded scan across indexes, document limits, continuation and performance; never truncate silently and label it complete.

## 5. Draft editor and reusable records

Use an accessible compact form with customer, invoice currency, issue date, terms, line items, one discount, optional notes and live totals. Default currency/term days from settings, issue date from business-local today rather than UTC or browser-local date. Allow explicitly chosen valid issue dates within the approved civil date range; no invented restrictions. Support standard/ad hoc as ordinary manual or catalogue-assisted billing, not distinct incompatible workflows. New invoice has no number. Use existing draft port for valid saved drafts (one or more lines); incomplete in-memory form may be edited without saving/issuing. Clearly explain validation, never fabricate a saved incomplete draft.

Customer selector uses bounded active directory query; support existing customer and creating a new customer inline or an equivalent editor-preserving flow using existing validated save operation. No hard deletion. Do not lose unsaved invoice when adding customer/service. Reuse service search scoped to invoice currency; if implementing currency-filtered directory query, ensure it filters across pages, not only first page. Selecting service copies description and exact unit rate into editable line values, retains applicable service ID; later catalogue changes do not alter copied terms. Manual custom lines need no service reference. Allow editing copied values consistently with adapter. If a selected service becomes archived or currency-mismatched before save, explain and offer an explicit detach/replace action, retaining manually entered values; no silent relinking or conversion. Archived customer cannot be selected for new draft; existing history remains accessible. Respect approved adapter rules for editing/issuing older drafts with archived references.

Support add/remove and accessible reorder controls for up to 1,000 lines with stable client-side keys, predictable focus and no cross-line value leakage. No drag-only interaction. At least one line required to save. Optional notes blank maps to undefined according to current inheritance rules; if users need explicit clearing versus inherited default, document actual semantics and avoid ambiguous preview. For currency changes preserve exact strings and require review/explicit resolution of incompatible linked services; do not exchange-convert, silently round or clear amounts.

## 6. Exact calculation, validation and display

Use `calculateInvoice` and approved money/currency/date functions for live values and adapter checks. Keep quantity, unit rate, fixed discount and percentage as strings throughout editing. Validate up to 18 integral and 6 fractional digits, positive quantity, nonnegative rates, 0–100% percentage, fixed discount not exceeding subtotal after rounding, at most 1,000 lines and 24 integral digits for posted results. Half-up per line then sum rounded lines, one invoice discount, canonical currency-scale totals. Zero total allowed. Reject invalid/overflow inputs rather than clamping or showing plausible stale totals as current. No binary float amount calculations or formatting. Use exact display helpers (currency code always visible, locale where appropriate, preserve meaningful rate/quantity precision); test ZAR, JPY, KWD and CLF, large amounts and 0.335 line-rounding case. Do not reimplement financial math in JSX or Zod.

Keep per-line errors near controls and a clear calculation-error summary. Incomplete invalid values show unavailable totals with guidance; never label them saved or issueable. Use business today explicitly, validated civil dates and invoiceDueDate. Support inherited default days, explicit custom calendar days and explicit due date >= issue date. Display actual effective due date and distinguish inherited versus fixed choice. Re-read defaults at review. Preserve recurring due-date semantics in shared views but do not add recurring invoice editor now.

## 7. Saved draft contract and immutable detail

Expose a typed invoice editor read model with all editable inputs currently persisted (origin, customer, currency, ordered line IDs/values, discount rule, terms and notes), revision and effective calculation. Existing InvoiceView is insufficient to reconstruct discount/terms/notes reliably; extend narrow application contracts rather than casting hidden row fields or reading tables. Reopen drafts exactly, distinguish inherited values from explicit values, preserve revision and generation. Save via saveDraft with exact request and stable operation ID, show success only after commit. No implicit number or receipt.

For numbered invoices detail uses frozen payload and original document metadata, not current business/customer/service/defaults. Display full frozen values and document status; allow only legal actions. Pending recovery uses existing frozen payload, identifier and revision. No editing or replacing numbered terms. Allow read-only details for preexisting staged/recurring documents without building those creation flows; avoid incorrect ordinary actions on them. Use original bytes via scoped original lookup with digest verification for eligible issued/cancelled records. Keep metadata-only lists. If original unavailable or historical missing, say so; do not regenerate and call it original. Download only persisted original bytes, safe stored filename, revocable object URL, no external sharing, no automatic email. A draft summary is never a downloadable issued invoice.

Duplicate through existing transactional duplicateDraft into fresh ordinary draft with new identity, business-local issue date, no identifier/payment/receipt/stage/period or frozen snapshot. Preserve exact copied line content under editable bounds; clearly explain if source cannot be duplicated due to archive, unsupported currency or rate constraints. Require no silent truncation. Cancellation/void follows section 11.

## 8. Live preview and responsive layout

Desktop: editor and live readable document summary side by side at an appropriate breakpoint, with clear financial totals and actions. Mobile: labelled Edit/Preview switch preserving complete form state and focus, no accidental remount/reset. At 320/390 CSS px, long names, amounts and line descriptions must wrap or use clearly scoped scroll areas without page overflow; avoid shrinking text to illegibility.

Preview in this milestone is a semantic HTML review, not an approved PDF or a pixel-faithful representation. Use monochrome document hierarchy: business identity/logo, provisional Draft label, billed-to, dates, line description/quantity/rate/amount, subtotal/discount/total, applicable notes/banking/terms/footer. Include exact code and values, no extra branding. Preview consumes no number and writes no financial state. Do not fetch/store blobs repeatedly during every keypress; use existing original-logo read and cleaned-up object URLs. Keep summary readable in both app themes while document preview remains neutral. Reserve actual A4 layout/font/geometry, pagination, glyph coverage and PDF preview for 08. Do not modify the numerical PDF reference or claim final visual PDF approval. No fake PDF export, print-as-issue or external rendering.

## 9. Review contract and confirmation

For a saved draft call `reviewInvoice`, display the returned financial values and applicable revisions, and after explicit confirmation pass the exact review unchanged to `reserveInvoice`. Never recompute a different request after confirmation or silently accept changed due terms, totals, lines, currency, period or stage. The adapter recalculates in its transaction. Any stale review/revision/generation requires fresh read and explicit reconfirmation; no number consumed by rejected stale requests.

Review the current contract's coverage of other material document content (business and customer identity/contact, logo ID, banking instructions, notes, locale/footer and defaults). The preview and confirmation must not show stale material content while reservation freezes something different. Extend the review token/read model narrowly to bind displayed material fields/relevant revisions and compare transaction-loaded authoritative content before number claim, preserving financial review semantics and exact legacy committed retries. Do not rely on a caller-supplied trusted snapshot, generic global ledger revision or mutable dialog closure. Include regression tests for concurrent customer/profile/banking/logo/default changes between confirmation and reservation; unrelated updates should not require reconfirmation unless a relevant contract revision intentionally does. Document conservative invalidation choices. Treat private review fields as in-memory request content; persist only approved frozen payload and digest/metadata, not unnecessary extra copies.

If confirmation is cancelled, read-only review changes nothing. Clearly distinguish saving draft, reviewing and issuing. Do not silently save unsaved edits as part of issuing unless an explicit labelled action and reviewed saved result make that behaviour clear. Existing stage/period gate checks remain authoritative.

## 10. Renderer port and issuance orchestration

Implement an application use case with an injectable renderer port taking frozen InvoicePayload plus any required verified logo bytes; returning prepared application/pdf Blob with suitable version/metadata. Render outside database transactions. Use actual LedgerPort reserve, read frozen payload/document, finalise and original operations; never synthesise numbers or amounts in renderer. Keep interface reusable in 08; defer receipt renderer implementation and PDF library selection to 08.

Normal application build in Implementation 07 has NO production renderer. Show a clear concise issuance availability message and disable or omit state-changing Issue/Retry PDF action until 08 supplies an approved renderer. Permit read-only review, draft editing and normal cancellation/download for existing eligible originals. Do not reserve real user numbers as a demonstration, ship a test fixture PDF, substitute an HTML printout or mark a document issued without original professional bytes. Test renderer is strictly injected from tests or isolated test-only browser harness, not shipped/imported in normal bundle. No environment flag/query parameter that enables a fake renderer in the production build. Verify production isolation explicitly.

In renderer-enabled test composition:
1. User explicitly confirms saved review.
2. Persist reservation using stable operation UUID and exact reviewed request.
3. Reload authoritative reserved invoice/document with frozen snapshot; handle prior committed retry result.
4. Render from frozen content and verified frozen logo outside transaction; never current profile.
5. Finalise with document ID, observed revision, payloadVersion, Blob and validated digest, using stable phase-specific operation identity.
6. Only after committed finalisation expose original and issued state.

Retain exact request/operation ID for uncertain responses while mounted. Separate confirmed reservation from render failure: show pending identifier, not a failed invoice creation or issued success. Retry pending document after reload using same reservation/payload/number and no second claim; recover committed original without rerender if already issued. If two tabs render concurrently, never overwrite first committed original, reconcile by rereading actual state; do not require different renderer bytes to replace it. Ensure stale/void/cancelled document cannot be finalised by late async result. Test crash-equivalent failure after reserve, render failure, quota/transaction failure during finalise, lost response after commit, concurrent attempts and refresh. If finalise reports an error after commit due to original-read failure, recover by state and report actual status rather than allocate again. No payment/receipt side effects. Document precise recovery and future renderer enablement path.

## 11. Cancellation, void and history

Provide explicit confirmation with required nonblank reason for eligible cancellation of issued ordinary invoice, business effective date under existing policy. Re-read current revision and eligibility at commit; never overwrite original bytes or reuse number. Settled invoice must reject cancellation and explain reversal is needed through later payment workflow; zero total may be cancelled if domain allows. No UI for payment/reversal yet. Void abandoned pending reservation using approved voidInvoice operation, with reason and retained identifier/history, including a clear explanation that the number will not be reused. Retry issuance unavailable without renderer in normal build; void existing pending ordinary records still legal. Drafts can be edited/duplicated, not numbered cancellation; do not introduce hard-delete or archive semantics absent approved policy. For cancelled/void states preserve readable history, action gating and original download where available. Do not cancel recurring obligations through invoice actions, or expose staged/recurring management beyond safe shared metadata/history. Document explicitly any state action deferred to owner milestones.

## 12. Navigation protection and asynchronous consistency

Improve on Implementation 06's unsaved hash-navigation limitation, particularly for invoice editor. Protect dirty edits for app links, sidebar, back/forward and reload where supported. Prefer a tested React Router-compatible navigation blocker; if current HashRouter declarative mode cannot support it, evaluate a minimal data-router/createHashRouter migration with equivalent routes/static base/history and regress all existing navigation behaviour. Do not implement brittle blanket click interception or claim protection for impossible browser events. Browser beforeunload prompt remains best-effort. Use accessible confirmation with Stay/Discard; never auto-save incomplete data. Edit/Preview switch and inline customer creation must not trigger discard. Consider sharing guard with prior settings/directory forms if narrow and safe, no broad rewrite. Explicitly document remaining limitations.

Handle dirty edits during cross-tab refresh, lost response retry, stale generation and route change. Do not replace dirty draft with newer data automatically; user may load latest after confirmation. Prevent submission from stale snapshots, including review dialogs that remain open across context changes. Stable operation IDs for retries, disable duplicate clicks, preserve values and errors, guard unmounted or superseded response callbacks. Do not store private drafts or requests outside IndexedDB to implement recovery. Pending reservations recover through ledger queries after reload.

## 13. Accessibility and visual design

Continue original minimal neutral design, local Inter, existing tokens and shell. Use readable table semantics, compact controls and tabular monetary columns, no gradients, excessive cards or gratuitous graphs. Keyboard-accessible customer/service selection, line actions, dialogs and navigation; visible focus, accessible errors/live status, confirmation focus on safe action, restore focus appropriately after remove/close/submit. On route changes focus meaningful heading/main with tested announcements where appropriate, not stealing focus during background refresh. Ensure at 320/390 CSS px, tablet, desktop and 200% zoom with light/dark/system. No inaccessible custom combobox if a simpler bounded search/select works. Verify using actual Chromium and report manual screen-reader limitations.

## 14. Query extensions, schema and financial safeguards

Use existing V2 ledger, application scope/generation and transactional operations. Add bounded list/detail/read/review ports and only necessary mutation extensions. If adding indexes or changing stored row fields, document physical migration, test V2 to new version and stale/blocked upgrade/failure rollback, preserve original blobs, frozen payloads, sequences and operation replay. Do not manufacture a version for TypeScript-only contract changes. Preserve decoders and relationship checks. No financial localStorage fallback or database reset. Validate all query inputs and returned records; no raw table escape hatch in UI. Reuse domain status/amount checks rather than a second balance engine; full historical/report aggregates deferred to 12.

## 15. Testing and coverage

Reported baseline: 438 Vitest (369 domain, 49 adapter), 100% domain line/branch coverage, financial-write/review modules 93.84% lines/85.88% branches; overall adapter 91.27% lines/84.85% branches; 5 real IndexedDB and 11 production Chromium E2E. Preserve these tests and meaningful financial coverage; target >=90% line and >=85% branch for critical new orchestration and financial writes, explain gaps, no coverage gaming.

Add deterministic tests for:
- Exact live and saved arithmetic, discount, rate/quantity precision, invalid input, max bounds, currency/date and inherited/explicit terms.
- Reopen all draft values; stable line identity/order, customer/service lookup beyond first page, inline customer creation, changed/archived/currency-incompatible references, immutable snapshots after edits.
- Indexed list filters/search/sort/cursors, duplicate names/dates, full-set query correctness, scope, frozen name search, no Blob access, real statuses and zero amounts.
- Dirty editor navigation, mobile switch, lost-response retry, concurrent stale edits, review-content/financial mismatch, cancellation and void, duplicate without inherited identity.
- Orchestration with injected test renderer, real adapter integration, matching retries, failures/rollback, reload recovery, concurrent reservation/finalisation, changed logo/profile after reserve, frozen data and original-byte equality, no premature posting and no automatic payments.
- Normal application cannot invoke test renderer or claim invoice numbers for unavailable production rendering.
- Preserve setup/settings/customers/services/theme, static subpath, browser history and responsive shell.

Use Testing Library for interactions, fake IndexedDB for fast adapter tests, actual Chromium for real persistence/navigation/cross-tab behaviour. Extend isolated ledger-browser harness for genuine renderer-enabled issuance and failure tests; actual normal production E2E must verify draft/save/edit/reopen/list/duplicate/preview and safe disabled issuance gate. Use fictional fixtures only and no shipped test hooks. Avoid sleeps and flaky selectors; run independent browser contexts. Where a new migration is required, test real browser migration from representative V2 data including immutable numbered records, original bytes and audit replay, not merely an empty DB.

## 16. Performance and privacy

Implementation 06 reported shell 357.42 kB JS/115.79 gzip, CSS 25.03/5.74, font 48.25, async startup adapter 217.83/65.91, shared form 43.60/15.96 and money 35.57/14.91 kB. Report current initial shell plus startup dependencies and invoice route chunks/gzip. Avoid importing renderer/payment/reporting and full future feature code eagerly. Optimise expensive repeated calculations/list reads only where measured, preserve correct responsiveness for long invoice line sets. Document reasonable repeatable local observations; no claim of final Lighthouse targets. No third-party requests, remote fonts, analytics or private data in logs/URLs/commits. Keep fictional screenshots ignored. Normal build must exclude test renderer, fixtures and harness signatures. Backup/restore still pending; do not suggest this development build is the sole production ledger.

## 17. Documentation and exclusions

Update README milestone status, development/review commands, actual invoice routes, draft/preview/issuance availability, recovery flow, navigation guard limits, query semantics and any schema/architecture decisions. Link new guide if useful; update design system/local database contracts and testing docs consistently. Preserve this specification and earlier ones.

Exclude professional PDF engine, Source Sans 3 packaging, actual production renderer/issuance activation, receipt/payment UI, staged creation/project editor, recurring plan/period UI, overview/reporting, backup/import/restore, Supabase/auth/cloud, email/reminders, payment gateway, FX, VAT, licences, hosted workflows and deployment. No modification of numerical PDF geometry or archive. Do not introduce alternative billing policies or misleading completed placeholders.

## 18. Verification and visual acceptance

Run actual local verification:
1. Reproducible npm ci; dependency/lockfile review and full/production audit.
2. npm run check.
3. npm run test:domain:coverage and npm run test:ledger:coverage, plus orchestration/component tests/coverage.
4. npm run test:ledger:browser and npm run test:e2e, including all existing shell/workspace regressions and new invoice journeys.
5. Dev and production preview, static subpath reload, same-origin assets, responsive/keyboard/theme/navigation checks, actual build chunks and fixture/renderer isolation scan.
6. Documentation links, diff --check, staged privacy and import boundaries; verify main/archive/previous specs/numerical reference unchanged.

Capture ignored fictional screenshots of empty invoice list, populated list/filter, editor desktop with summary, mobile Edit and Preview, draft detail, review and disabled issuance message, dark mode and long/validation case. Give exact paths and local review URL. No user data in screenshots. Report actual results and skips/blockers; never claim unexecuted checks passed. Independent technical review and user visual acceptance required before merge.

## 19. Git and final report

Continue on `implementation/07-invoice-management`. Commit:

`feat: implement invoice management and issuance orchestration`

Push only existing implementation branch and verify remote commit/tree matches clean local state. Sanitise authentication error reports; use authorised alternative only if available. No merge/main push, force-push, branch deletion, hosted checks or deployment.

Final report: repo/branch/base/commit/tree/message, routes and functional journeys, exact math/display, draft read/write and query contracts, migrations if any, review-content safeguard, renderer port and real issuance gate, retry/concurrency/recovery behaviour, unsaved-navigation protection and limits, test counts/coverage and real browser evidence, audits, chunk/startup comparison and isolation proof, screenshots and review instructions, changed files, decisions/assumptions, incomplete work and blockers. Distinguish verified behaviour from proposed future functionality. Leave branch for independent review and user visual approval.
