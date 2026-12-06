# Implementation 08 — Professional PDF Engine

## 1. Objective and baseline

Act as a senior browser-based PDF rendering engineer and TypeScript developer specialising in professional financial documents, embedded fonts, measured typography, pagination, accessibility and durable financial issuance.

Implement the actual invoice and receipt PDF renderers, genuine draft PDF preview, original-byte viewing/download and the production invoice issuance integration. Preserve the approved monochrome A4 design. The only intentional typography change from the historical layout is Source Sans 3 instead of Lato; allow measured reflow for content, new identifiers and supported financial cases, not an unsolicited redesign. Receipt composition is included; payment confirmation, receipt issuance UI and receipt history management remain Implementation 09.

- Repository: `black-panther-is-mpondo/invoice-generator`
- Verified main: `b0a1973b79677938f2d92302f869fc930a2d1a4b`
- Existing branch: `implementation/08-professional-pdf-engine`
- Legacy archive: `922fa04cfc0a54808ad189cf93f79aa23840dd91`
- Numerical PDF reference: `references/invoice_layout_spec.json`, Git blob `d11b97ccd00cb3c84dacbeab65cf44bde0d1706f`

Read global and repository AGENTS.md. Verify repository, remote, working tree, base and fetched refs. Continue on the existing implementation branch, whose first commit is this specification. Preserve unrelated local edits and prior branches. Do not reset, recreate the branch or change the archive.

## 2. Authoritative references and visual acceptance gate

Read [PDF specification](../pdf-specification.md), [financial rules](../financial-rules.md), [product scope](../product-scope.md), [design system](../design-system.md), [architecture](../architecture.md), [database design](../database-design.md), [local database guide](../local-database.md), [invoice management guide](../invoice-management.md), [financial domain guide](../financial-domain.md), [document issuance ADR](../decisions/002-document-issuance.md), [legacy audit](../legacy-audit.md), [testing strategy](../testing-strategy.md), [roadmap](../implementation-roadmap.md) and [Implementation 07](07-invoice-management.md).

Inspect the numerical reference JSON in full, and archived `src/invoice_generator/layout.py`, `renderer.py`, `payment_receipts.py`, related staged models and renderer/receipt tests at the pinned legacy commit. Use git show or another read-only archive access; do not switch or modify the archive. The JSON structured geometry wins over conflicting prose, notably payment panel top 582.89 pt, not 578.89. Preserve the original JSON byte-for-byte. Approved current product rules override outdated archived accounting behaviour and the historical Lato requirement.

Original private approved invoice and receipt PDFs were not available during the repository audit or preparation of this specification. Do not claim direct visual parity or invent the missing originals. If the user authorises local comparison with originals or approved redacted equivalents, inspect only the specified local files; never commit, upload, log contents of, or redistribute them. Use an ignored private location for those materials, never a production asset path. If unavailable, deliver the implementation, fictional comparison documents and measured geometry evidence based on the JSON and archive, explicitly record the limitation, and request visual sign-off on the new invoice and receipt examples as a merge gate. Footer treatment, free-form banking representation and any deviations from reference need specific review. Do not block useful engineering work just because original private files are absent.

## 3. Renderer selection spike and dependencies

Compare jsPDF with controlled drawing, jsPDF + AutoTable where relevant, and at least one credible browser-capable alternative (e.g. pdf-lib with embedded-font support). Use official current documentation and npm registry metadata, inspect actual compatible versions and licences. Compare a small reproducible two-line fixture and a stress fixture using Source Sans 3, exact geometry, selectable Unicode text and extraction, word spacing, text width measurement, font metrics, long identifiers, raster contain fitting, multi-page flow, custom panels, browser bundle size and render speed. Select the smallest reliable approach that satisfies the approved design. AutoTable is optional, not mandatory, and must not own layout at the expense of reference geometry.

Avoid HTML canvas screenshots or browser print as the primary PDF generator. Do not introduce server-side rendering, cloud conversion, third-party runtime requests, a heavyweight React PDF stack without demonstrated need, or alternate templates. Pin only used packages, keep current toolchain and strict peer/engine checks, commit lockfile, clean npm ci. Keep comparison-only packages and generated artifacts out of normal dependencies/build if not selected. Record options, evidence, version decisions and trade-offs in a concise ADR/guide. Audit full and production dependencies without forced breaking upgrades.

## 4. Font packaging and character support

Use authentic open-licensed Source Sans 3 static fonts in Regular (400), Semibold (600), Bold (700) and Black (900) or a measured equivalent mapping if the renderer supports an appropriate variable font. Validate real font family, style, glyph metrics and embedded resource names; never relabel a Bold or Helvetica substitute as Semibold/Black. Prefer a reproducible pinned package or verified upstream release, record version/source/checksums and required OFL attribution. Keep public-source font assets separate from private assets; load same-origin only and lazily with the renderer. Do not distribute proprietary font files or provide standalone font files to the user.

Determine supported Unicode coverage and shaping policy using actual cmap and renderer results, not assumptions about Unicode support. Preserve supported names and natural diacritics exactly; test composed/decomposed accents, international Latin text, currency strings and punctuation. For characters or complex scripts unsupported by Source Sans 3 or the selected renderer (including RTL/shaping requirements), use a justified, tested, licensable fallback only if appropriate; otherwise show a clear pre-issuance error identifying affected field(s). Never silently drop glyphs, replace names with ASCII, emit tofu/black boxes or transliterate private customer names. Use document currency codes, not a mandatory currency symbol requiring extra glyphs. Record actual limitations and future internationalisation scope.

All PDFs contain selectable text and embedded fonts, vector shapes and bounded raster logo only. Use the real ascender/descender/line metrics, measured string widths and 0.5 pt natural-word spacing where specified; include spacing in wrapping/right alignment. Do not apply extra spacing to identifiers, amounts, account numbers, emails or spaced labels. PDF theme remains white/monochrome independent of interface theme.

## 5. Renderer architecture and data contract

Keep pure domain unchanged. Put PDF composition under a narrow infrastructure renderer module, with shared layout primitives and typed input validation. Use application ports for `InvoiceRenderer` and a corresponding receipt renderer contract compatible with later receipt workflow. Consume frozen `InvoicePayload` and `ReceiptPayload` exactly, including renderer profile `a4-monochrome-v1` and version 1. Do not read current mutable profiles, call ledger writes, claim numbers, confirm payments, generate dates or recalculate monetary obligations in renderer. Use supplied immutable logo bytes and frozen locale/currency scale. Validate input and version, reject malformed or inconsistent render values using existing domain validators where appropriate. Never silently repair frozen history.

Share rendering primitives across invoice/receipt and draft PDF preview. Distinguish draft preview view model from issued payload; no forged UUIDs, official identifiers, reservations or fake payments just to satisfy a type. Preview may use current valid editor input and effective preferences, or saved review content. Use explicit visibly provisional identifier and DESIGN PREVIEW / NOT ISSUED on every preview page; no such label in issued originals. Never rely on UI-only label for a downloadable provisional artifact.

Return valid application/pdf Blob, matching payloadVersion and SHA-256 where contract requires it. Compute bytes outside write transactions. Verify byte length within existing 32 MiB PDF adapter limit. Ensure supported logo PNG/JPEG/WebP (convert losslessly/appropriate raster representation in memory if required by PDF library, maintain aspect and alpha where supported), 4 MiB / dimension limits already enforced, no arbitrary remote image load. Missing/corrupt referenced logo fails explicitly; do not silently substitute a different logo. No logo is valid. Render based on frozen original asset, not current business logo.

## 6. Reference geometry and design

Use top-left PDF point coordinates. Apply reference positions to a normal two-line, short-content fixture when measured content fits. Minor font metric offsets are permissible and must be documented. Treat all reference baselines as baselines, not glyph tops. No global shrink-to-fit or rasterisation.

| Region | Reference target |
| --- | --- |
| Page | A4 portrait 595.28 × 841.89 pt; x=48 to 547.28; 499.28 pt content width |
| Header rules | Top y=47, thickness 2 pt; lower y=162, 0.8 pt |
| Logo | x=48, y=80.4, 61.6 × 52.096 pt, contain/centre |
| Brand/title | Brand x=136, name baseline 90, descriptor 106, contacts 124/139; invoice title right x=547.28 baseline 91, number baseline 115 |
| Customer/dates | Bill-to x=48, label baseline 197, name 232, email 256; separator x=351; date x=369, values baselines 219 and 271 |
| Items | Heading baseline 312, rule 325, table header top 338 and height 28; description x=60, max right 314; qty/rate/amount right edges 343/437/535.28 |
| Rows | First description baseline 384, numbers 385; nominal 47 pt rows and first separator y=404 |
| Subtotal/total | Subtotal baseline 480; total box x=322,y=498,w=225.28,h=60,r=12; total amount right x=532.28 baseline 545 |
| Payment panel | x=48,y=582.89,w=499.28,h=138,r=12; minimum gap 24.89 after total box |
| Terms/footer | Terms heading/text baselines 743.9/764.9; footer rule 777.89, footer baseline 797.9 |

Use actual JSON sizes, colours and weights mapped to Source Sans 3. Ink #141514, muted #666B68, hairline #DDE0DC, table/total #F4F5F3, payment #F7F8F6, paper white. Preserve visual whitespace, rules, rounded panels, right alignment and hierarchy. Title INVOICE, not TAX INVOICE; no VAT fields or claims of tax compliance. Preserve legacy business address omission in issued invoice composition as explicit JSON reference instruction unless user approves a change; reconcile with current profile/HTML summary, explain difference or align review preview. Display supported customer contact/address according to measured layout and approved product scope. Generic phone label rather than incorrectly treating all phones as WhatsApp. Use real stored optional descriptor, don't derive fictitious branding. Avoid invented footer copy where none is configured.

For continuation pages preserve same content margins, restrained header with document identity, repeated table headers as applicable and footer. Proposed footer decision: retain configured message; show concise page X of Y on multi-page originals (and page indicator on previews), omit historical EXAMPLE label and prototype marker from issued documents. Single-page issued footer remains minimal. This is a proposed resolution of the archive/JSON conflict, not prior visual approval; show examples for user sign-off.

## 7. Invoice composition

Support all five approved invoice origins through typed optional stage/period data, not separate duplicate layouts. Display frozen issuer/customer/logo, identifier, issue/due dates, line descriptions, quantity, exact unit rate, per-line total, subtotal, rounded discount when present, total and applicable notes/terms/banking/footer. Use exact code/locale-aware formatting without binary float conversion, including 0/2/3/4 minor units, very large amounts and up to six editable fractional digits. Preserve meaningful sub-minor unit-rate/quantity precision. Use frozen values, no renderer-side monetary arithmetic. Keep currencies visible with all financial figures unambiguous. Ensure zero amount clearly shows zero due.

For deposit/final: show agreed value, deposit percentage/amount and remaining/final stage amounts from frozen stage fields, reference deposit identifier on final invoice, demand only correct stage charge. For recurring: show exact billing period inclusive dates (derive inclusive end via existing date function), frozen charge and any applied settlement/still due, including zero still due for already settled period. Distinguish face value from amount due. No second obligation or extra discount. Use typed data and not substring detection.

Banking is currently a free-form text field in the application, unlike the archived four typed fields. Preserve the panel shape, heading/reference hierarchy and whitespace as feasible. Render frozen free-form banking text faithfully with line breaks and measured wrapping; do not guess or split unlabelled values into incorrect account-holder/routing fields. For well-defined explicit labelled content a conservative deterministic layout can use columns without dropping data; document policy. Do not add a schema migration for speculative bank fields. Include reference identifier when payment instructions are applicable. Omit optional empty blocks and reflow. If a normal fixture differs from the four-field legacy panel because of this contract, disclose and show side-by-side geometry/examples. Do not silently rewrite banking information or introduce payment links/QR codes.

## 8. Receipt composition

Implement receipt renderer for confirmed, immutable receipt payloads supplied by fixture or future application port. Do not derive receipt data from an unpaid invoice or generate a receipt automatically. Reuse invoice typography, header/logo, customer/date hierarchy, vector rules, panels, margins and footer. Start from archived receipt layout: title baseline 91 at 24 pt; number baseline 115; customer label baseline 197; received date baseline 219; payment section baseline 332 when content fits; panel starts 34 pt below section and amount box 18 pt after panel. Measure archive code and preserve its actual semantic/visual hierarchy, reflow as needed.

Show receipt identifier, receipt document date and distinct received date, payer, purpose/method/reference when supplied, confirmed payment status as at issuance, linked invoice identifier(s) when available and exact amount received. Standalone receipt shows stated purpose without fabricated invoice. For staged receipt show agreed project total, deposit or final received, frozen remaining project balance and relevant stage references. For recurring receipt show every allocated period including nonconsecutive intervals, explicit allocation amounts and optional linked invoice identifiers; multi-period totals remain frozen payment amount. No false continuous date range replacing actual list, no fabricated invoice reference for period without invoice. Receipt original remains unchanged on later reversal; app will show reversal separately in 09. Do not render a reversal as a new original positive receipt. Exclude invoice-only banking/payment terms unless justified by approved receipt design. Multi-page receipt must work, not fail merely because content does not fit one page.

## 9. Measured wrapping and pagination

Use shared layout planning/measurement/drawing with inspectable bounds. Prefer a two-pass layout for total pages/footer and deterministic placements. Measure actual font widths, natural word spacing, line heights, row content and labels. Maintain clearance between columns, heading/value groups, panels and footer. No clipped text, overlap, truncation, ellipsis hiding financial/legal fields, off-page draw or unbounded loop.

Support long unbroken names, email, identifiers, bank/account references, addresses, notes/terms/footer, wide/portrait/transparent logos and extreme valid amounts. Wrap long tokens at safe character/grapheme boundaries with a clear policy preserving extractable content; do not insert ambiguous characters into financial identifiers. Keep quantities/rates/amounts associated with the same row. If normal columns cannot fit maximum values, use measured alternative row arrangement with explicit labels, not smaller illegible font or dropping digits. Document minimal readable type size and justified layout changes. Respect valid domain input bounds rather than silently reducing accepted amount/line lengths. For extremely large allowed text/page output exceeding resource or 32 MiB limits, fail before issuance with actionable reason and leave draft or pending state recoverable. Do not hang or allocate unbounded memory.

Paginate 1–1,000 lines, split long descriptions safely across continuation rows/pages with unambiguous association, repeat table header, keep totals together when feasible, move summary/banking/notes/terms panels to next page or split them at measured natural boundaries. Reserve footer space on every page. Ensure each page makes progress, no gratuitous blank pages, no orphaned heading, no summary forced onto separate page if it reasonably fits. Apply equally robust long receipt allocation and notes flow. Handle no optional data without meaningless empty panels. Add geometry invariants against calculated layout plan and independent actual PDF inspection.

## 10. Genuine PDF preview and viewer

Replace/supplement Implementation 07 semantic HTML summary with genuine locally rendered PDF preview for valid complete draft data and saved review. Preserve the accessible readable HTML summary as a fallback/alternate, especially when PDF viewer unavailable or loading. Desktop side-by-side editor and PDF preview; mobile Edit/Preview switch preserves unsaved state/focus. Provide practical page navigation/zoom or native viewer controls, accessible labels, full-width viewing without horizontal page overflow. Evaluate embedded browser PDF viewer vs a lazy local PDF.js viewer; choose minimal reliable solution and document compatibility. If using PDF.js, self-host worker/assets, prevent remote loads and unsafe interactive PDF features, pin compatible version and audit. No external viewer URL or data upload.

Preview is read-only, no sequence allocation, reservation, ledger mutation or receipt creation. Clearly mark draft preview in PDF and UI. Render only when inputs valid; show unavailable state and errors for invalid/unsupported content. Do not show stale last-valid PDF as if current. Use bounded debounce/coalescing, cancellation or generation tokens for out-of-order asynchronous renders, revoke replaced Blob URLs, cleanup on unmount/navigation, avoid full rerender for unrelated UI changes. Avoid storing draft PDFs or private requests outside ledger. Do not auto-download preview or expose it as issued original.

For numbered issued/cancelled documents, view and download verified stored original Blob, not rerender from current settings. Pending documents may show frozen semantic summary and, where safe, explicitly provisional preview without claiming issuance. Keep original display distinct from draft preview; handle missing/corrupt artifact explicitly. Filename comes from stored metadata. Preserve no automatic email or external sharing.

## 11. Production issuance and recovery

Connect real approved renderer to existing `invoiceIssuance` orchestration and shared managed ledger connection. Extend lazy invoice capability narrowly for reserve/finalise/original; do not open an independent database, bypass existing review or duplicate lifecycle logic. Keep PDF libraries/fonts lazy, loaded only for preview/issuance/original viewing as appropriate.

For valid saved ordinary draft, obtain and display exact `reviewInvoice` financial and document-facing content. Before enabling confirmation, complete rendering preflight (including font coverage, logo decode, layout constraints and size) of the actual reviewed values using an appropriately conservative provisional identifier. Do not consume a number for an obviously unrenderable draft. Final identifier may vary in length; support maximum valid identifier layout. Preserve review freshness checks: explicit confirm, unchanged exact review and generation, authoritative revalidation inside reservation transaction. If stale, refresh and require renewed explicit confirmation. Never automatically reserve on opening preview, saving draft or clicking download.

Activate Issue invoice only with real renderer ready and explicit user confirmation. Use stable reservation and finalise operation UUIDs; store exact requests in memory for uncertain retry. Render frozen payload and verified original logo outside transaction; commit original bytes/hash/state atomically via existing adapter. Only then report issued and enable verified original download. No test renderer or fabricated PDF in production. Keep test-only renderer for fault injection confined to isolated harness.

On render/storage failure after reserve, clearly show pending identifier and correct status, Retry PDF action using same reservation and no number reallocation. If reservation response uncertain, retry exact operation or reload record before issuing again; no duplicate claim. On reload recover pending via persisted invoice/document ID and payload. If finalise committed but later read/download failed, report issued with separate original retrieval failure. Race competing renders safely: first committed original wins, other tab rereads/verifies existing bytes, no overwrite. Void blocks late completion. Preserve user-visible cancellation rules and audit, generation/revision checks. No payment/receipt side effects. Handle renderer lazy-load errors, font fetch errors, offline after cached app resources where supported, quota and unsupported character errors. Do not promise full offline reload/PWA until implemented.

Production capability is implemented for local review on this branch; no merging/release/deployment or assertion of final design approval before independent technical and user PDF visual acceptance. Staged/recurring invoice creation UI and receipt issuance remain gated by their own later features. Existing historical records remain readable.

## 12. Verification: PDF structure, content and visuals

Generate repeatable fictional fixtures in ignored output directory, never commit PDFs, raster outputs, real profile data or source private references. Include:
- One-line and normal two-line ordinary invoices, with and without logo, exact reference-style fields, both discount types and zero total.
- Deposit and final invoices, recurring unpaid and prepaid invoices, every receipt type (ordinary, standalone, deposit, final, one/multiple nonconsecutive recurring periods).
- Currency scales ZAR, JPY, KWD, CLF, fractional quantity/rate, extreme exact values, long identifier, name, email, address, notes/terms/banking/footer, portrait/wide/alpha logo, unsupported glyphs.
- Three-plus lines requiring reflow, many rows, a description spanning pages, 1,000-line boundary, and multi-page receipt allocation list. Include a practical output-size/resource rejection test without huge committed fixtures.
- Draft/issued comparison, every preview page marker versus none in issued originals, dark/light theme independent output, original byte hash after profile/logo/default changes and reload.

Inspect actual PDF bytes with independent parser (PDF.js/test-only tool or locally available Poppler/pdfium/PyMuPDF, justify choice); assert A4 media boxes, page count, embedded actual fonts/weights, selectable extracted text, exact monetary strings and identifiers, no unexpected glyph replacement, all expected rows/allocations and correct dates/labels, no prototype marker in issued documents. Test actual page coordinates/bounding boxes or independently measured extracted text positions against reference anchors and clearances; a layout-plan unit test alone is not proof of rendered geometry. Account for measured font metric differences and document tolerance before comparison, not retroactively inflate it to pass.

Rasterize representative PDFs at 150–200 DPI and inspect every page of the normal and representative multi-page/stress fixtures. Check overlaps, clipping, footer clearance, logo containment, balanced whitespace, number alignment, table reflow, missing glyphs. Use a second available renderer/viewer for representative normal and long PDFs where practical, report actual tool/version and limitations. Visual comparison to private approved originals only if available/authorised. Provide a concise measured-anchor/deviation table and fictional reference screenshots for user visual review. No invented visual evidence; clearly identify automated versus manual checks. Do not rely solely on matching generated text or PDF magic bytes.

## 13. Testing and financial regression

Baseline reported: 475 Vitest tests, 369 domain, 69 ledger; domain 100% lines/branches, draft/document/review 92.68% lines/86.48% branches, issuance orchestration 92.53%/86.20%; 7 real IndexedDB Chromium and 14 production E2E. Preserve existing test quality, financial targets >=90% lines / >=85% branches for critical write/orchestration paths. Add meaningful renderer/layout/preview tests and coverage, document gaps. No artificial coverage or broad test weakening.

Add unit tests for text measure/wrap, alignment, geometry, font coverage and unsupported glyph preflight, typed invoice/receipt composition, exact formatting, pagination/progress, preview vs original, input/resource limits and failure paths. Add independent PDF parser/actual raster tests with repeatable fixture generator (separate test command, tool setup documented, no external requests during render). Assert original hash equality across reread; do not require independent render calls to have identical file IDs/timestamps unless deterministic byte contract explicitly chosen. Require deterministic financial content/layout for same frozen inputs and renderer version.

Add application/adapter and real Chromium end-to-end tests using actual renderer: edit/preview no number, saved review confirmation, stale content rejection, issue and persisted original download, close/reload/reopen same original bytes, cross-tab competing issuance, render failure and same-number recovery, genuine storage abort or labelled simulated quota, lost response, void late completion, profile/logo edits after reservation, no payment/receipt writes. Test font loading and unsupported characters without claim, preview async races/URL cleanup, responsive actual viewer, keyboard and static subpath. Preserve isolated fake-renderer harness for deliberate fault injection and existing navigation regressions. Test actual receipt composition fixtures without adding receipt business UI. Manual screen-reader and broader browser QA may remain 14, disclose what was not executed.

## 14. Performance, bundle and development watcher

Implementation 07 reported initial shell 419.44 kB JS / 134.83 gzip; lazy invoice adapter 36.00/10.94 kB; prior workspace adapter 217.83/65.91 kB, shared form/money 43.60/15.96 and 35.57/14.91 kB (re-measure current baseline if necessary). Do not import PDF renderer/fonts/viewer into shell/startup or unrelated routes. Report actual compressed/uncompressed initial and lazy chunks, fonts, viewer/worker assets and cold/warm loading. Avoid base64 duplication of four fonts in initial JS; measure actual chosen packaging and resource reuse. Use lazy caching scoped to immutable fonts/config only, not leaking private documents. Coalesce preview work and measure UI responsiveness. Consider Web Worker only if needed and measured; no speculative complex infrastructure.

Benchmark normal one/two-line PDF cold and warm with repeatable local harness, report hardware/browser, iterations, median/p95, bytes/pages, and longer document scaling. Target ordinary warm p95 under one second per approved architecture, report gaps and optimisation choices, do not claim final hardware/Lighthouse guarantee. No network requests to external service or remote fonts. Preserve exact calculations and reliability over superficial bundle reductions.

Address Implementation 07 developer-experience finding: configure Vite dev file watcher to ignore generated coverage, output, Playwright reports and test-result artifacts as applicable, without ignoring real source/config changes or interfering with existing test harness. Verify generating ignored artifacts does not trigger app reload, source edit still does. Keep change narrow.

## 15. Documentation and privacy

Update README milestone status, usage/review/test commands and real invoice issuance availability. Add concise renderer guide/ADR covering chosen library, versions, font source/licence, supported scripts/glyph policy, measured anchors, reflow/pagination, banking/free-text and address/phone mapping, footer decision, receipt variants, preview/issuance/recovery, size limits and performance. Update PDF/design/architecture/invoice management/local database docs only for actual decisions and resolved boundaries. Preserve numerical JSON, prior specifications and archive. Clearly identify original-reference availability and visual acceptance requirement.

Never commit real user business/customer/bank data, logos, private PDFs, screenshots, backups or generated PDFs. Use fictional fixtures and ignored outputs. No private data in URL, telemetry, logs or third-party service. Font licence/source attribution is not a change to repository software licence. Keep local-only storage warnings; backup/restore remains 13. Do not automatically populate actual user's ledger or issue real client documents during testing.

## 16. Explicit exclusions

No new document templates, theme-derived PDF colour, tax/VAT, redesign, software licence choice, email/reminders, bank/payment gateways, automatic payments or receipts, receipt management or settlement UI (09), staged billing creation (10), recurring management (11), reporting (12), backup/import/restore (13), Supabase/auth/cloud, hosted workflows, deployment or release. No production fake renderer. No change to approved amount rounding, numbering or ledger invariants. No database schema migration unless an unavoidable concrete requirement is documented with non-destructive tests and review; prefer existing payload/profile/version contract.

## 17. Verification and visual acceptance

Run actual local checks and report:
1. Renderer comparison spike, font provenance, dependency/lockfile review, clean npm ci, full and production npm audit.
2. npm run check.
3. npm run test:domain:coverage and npm run test:ledger:coverage, renderer/layout/preview test command and coverage.
4. npm run test:ledger:browser and npm run test:e2e with real production PDF workflow and existing regression suite.
5. Repeatable fixture generation, independent PDF extraction/font/geometry checks and raster inspection; measured reference deviation table, visual evidence for invoices/receipts and multipage/stress.
6. Dev/production preview, static subpath, same-origin fonts/worker/assets, keyboard/mobile/desktop/light-dark/200% zoom, watcher ignore verification, actual bundle and timing report, test fixture isolation.
7. Documentation links, import boundaries, git diff --check, staged privacy and protected main/archive/prior spec/reference checks.

Provide exact ignored local paths for fictional review PDFs and rendered page images/screenshots, e.g. `output/implementation-08/`, plus commands to reproduce and local review URL. Include a small curated set of normal invoice, ordinary receipt, deposit receipt, final/recurring example, long multi-page invoice/receipt and actual editor PDF preview screenshots. Include all pages for representative multi-page documents. No user data. Distinguish reference-based engineering validation from original-PDF parity. If originals unavailable, user must explicitly approve generated fictional layout/receipt/footer examples against their intended design before merge; if genuine mismatch remains, report it. Never claim unexecuted tests or visual checks passed.

## 18. Git and final report

Continue on `implementation/08-professional-pdf-engine`. Commit:

`feat: implement professional PDF rendering and invoice issuance`

Push only this implementation branch; verify remote commit/tree matches clean local working tree. If auth fails, report sanitised exact error and use authorised alternative only if available. No merge/main push, force-push, branch deletion, hosted verification or deployment.

Final report: repository/branch/base/commit/tree/message; renderer spike options/evidence and selected dependencies; font provenance/weights/coverage/shaping limitations; invoice/receipt variants and actual reference geometry/deviations; free-form banking/footer/address decisions; preview and production issuance/retry/recovery; tests/counts/coverage, parser/font/extraction/raster evidence and actual browser outcomes; cold/warm benchmarks, bundle/chunks/fonts/worker isolation; watcher fix; exact local paths for PDF/PNG review and reproducible commands; audit, changed files, assumptions, unexecuted checks and blockers. Explicitly state whether actual private reference PDFs were available and directly compared, and whether user visual acceptance is still pending. Leave branch for independent technical and document-design review before any merge.
