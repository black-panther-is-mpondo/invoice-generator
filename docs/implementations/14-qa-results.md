# Implementation 14 QA results

Baseline `39a0a662db782e915ec74619032181c9af8754b8` on `implementation/14-quality-and-optimisation`, based on verified `main` at `f23e8fb25dcdf1c9a99a67a31774b4c531e41ba0`. QA used fictional records in isolated browser profiles and loopback origins.

## Environment

Windows 11 Pro x64 build 26200, AMD Ryzen 5 4500U (6 logical cores), 15.37 GiB usable RAM, Balanced power plan. Windows reported AC offline, so this run differs from the plugged-in reference condition. Node 24.19.0, npm 11.17.0, Playwright 1.65.2, Chromium 159.0.8154.6, Firefox 159.0, WebKit 27.2, Lighthouse 13.0.1 and Google Chrome 158.0.8127.108. The pinned browser download overlapped part of the initial campaign.

## Verification

- `npm run check` passed formatting, lint, strict app and tool types, 509 Vitest tests and the production build before and after the reporting change. Browser runs reused their respective builds.
- The Chromium end-to-end suite passed 22 tests on the final production build, including keyboard and focus at 320 px, desktop navigation, exact amounts, payment and receipt retry, PDF original bytes and backup restore with numbering recovery. The initial keyboard failure was addressed by starting the drawer test from the mounted skip link.
- `npm run test:e2e:matrix` ran Firefox and WebKit with one worker. Firefox tabs crashed in the sandbox, so the matrix ran again outside it. The native run passed 33 of 44 tests (Firefox 19/22, WebKit 14/22). Targeted Firefox reruns passed all three remaining cases after test fixes for HTTP 304 reloads and revoked Blob URLs. One intermediate logo rerun crashed during reload and the isolated retry passed. WebKit's keyboard test verifies link activation with explicit link focus because the Windows port skips links in its default tab order.
- Windows WebKit 27.2 failed document and logo workflows. An isolated native IndexedDB probe committed and read back a 141,073-byte ArrayBuffer, then aborted on a Blob of identical bytes with `UnknownError: Error preparing Blob/File data to be stored in object store`. The app retained pending documents when persistence failed. This blocks certification of the tested engine for those workflows. Safari itself remains unverified.
- `npm run test:ledger:browser` passed 7 tests, including V1 upgrade, concurrent numbering, settlement and receipt reservation, rollback, retry, and original-byte recovery. The separate 1,000-invoice test measured 13 ms for the first page and 190 ms for selective search.
- Development review used an isolated Chromium profile at `http://127.0.0.1:5173/`. At actual 200% browser zoom (683 CSS px from 1366), the Overview fit without page-level horizontal overflow in light and dark. With reduced motion enabled, keyboard open and Escape worked, visible focus entered the drawer and returned to its trigger, and its accessibility tree included the controls. Captures are local. Narrator is installed, but spoken announcements were unavailable to verify in the managed session.
- Inspected eight fictional PDFs (14 pages), including a browser-issued invoice with a portrait raster logo. Independent PyMuPDF inspection passed A4 geometry, embedded Source Sans 3, expected selectable text and amounts, text bounds and footer clearance, reference invoice anchors for the top rule, total box and banking panel, and the browser logo's aspect ratio and vertical anchor. Raster review covered ordinary and deposit receipts, receipts across two pages, an invoice across five pages, recurring and draft examples. The fixtures passed active-content inspection. App source uses standalone PDF links with `noopener noreferrer` and downloads.
- Private approved source PDFs were unavailable. User visual acceptance of the fictional output remains required before merge. Local review files are in `output/implementation-14/`, including `review.png`. Use `npm run dev` and open `http://127.0.0.1:5173/` for the app.

## Lab performance

Five cold navigations per route and profile with existing restored IndexedDB. Desktop at 1366 × 768 without throttling. Mobile at 390 × 844 with 4× CPU throttling, 150 ms latency and 1.6 Mbps down / 750 kbps up. HTTP cache was disabled and cleared. Each table cell gives p75 LCP in ms, CLS and the maximum scripted Event Timing duration per navigation aggregated at p75 in ms. Field INP remains unverified.

| Route | Small desktop | Small mobile | Representative desktop after | Representative mobile after |
| --- | ---: | ---: | ---: | ---: |
| Overview | 588 / 0 / 40 | 3,656 / 0.0495 / 80 | 1,560 / 0.0284 / 16 | 10,484 / 0.0495 / 72 |
| Saved invoice editor | 376 / 0.0158 / 32 | 2,276 / 0 / 80 | 240 / 0.0149 / 24 | 2,232 / 0 / 64 |
| Invoice list | 388 / 0 / 40 | 3,216 / 0.0001 / 56 | 256 / 0 / 32 | 3,328 / 0.0001 / 56 |

Small fixture (12 invoices, 5 customers, 12 periods) passed the exact ZAR 660.00 invoiced, 180.00 net paid and 780.00 outstanding assertions. The real two-line PDF with a 240 × 100 raster logo rendered at **174.8 ms warm p95** over 20 samples (target < 1,000 ms), with a 573.8 ms isolated Vite renderer import, 266.2 ms first render and 24.6 ms finalise commit. The UI backup validation and restore took 903 ms. The initial console retained these timings. The tooling now writes raw evidence to disk under `test-results/performance/`.

The first representative fixture was rejected by the duplicate-payment safeguard. Distinct fictional settlement dates resolved the fixture conflict. Subsequent baseline attempts reached the app and exposed report and mobile list searches that exceeded the original five-second assertions. The harness now waits for completed queries, records elapsed interaction-to-result time separately from Event Timing, and saves each completed route before proceeding.

The representative fixture (1,000 invoices, 250 customers, 120 periods) asserted ZAR 59,940.00 invoiced, 19,920.00 net paid and 43,020.00 outstanding. Reporting now overlaps independent IndexedDB lookups within each existing 64-row invoice batch. The same read transaction runs document, line, allocation and reversal checks and applies validated contributions in index order.

| Representative mobile Overview (p75) | Before | After |
| --- | ---: | ---: |
| LCP | 15,288 ms | 10,484 ms |
| Navigation to ready | 15,654 ms | 10,638 ms |
| Filter to result | 12,886 ms | 7,824 ms |
| Event Timing | 80 ms | 72 ms |
| CLS | 0.0495 | 0.0495 |

The direct report read fell from **4,849 to 2,414.5 ms p75**. The first page measured 61.8 to 88.3 ms and selective search 2,135.8 to 3,115.6 ms across the two runs. Listings use a different adapter path, and the cause of that variation remains unverified. Mobile selective search took 5,691 ms p75 to show its matching rows. Both representative runs passed the exact amounts and adapter list assertions. All navigation samples stayed on the preview origin without uncaught page errors or page-level horizontal overflow.

Representative PDF before/after timings in ms were warm p95 185.7 / 181.0, cold Vite module import 125.0 / 145.8, first render 277.7 / 273.3 and finalise commit 22.9 / 209.6. Each cold/commit value is one observation. Restore took 5,436 / 3,789 ms and backup export 2,326.4 / 2,323.5 ms.

The final `dist` was 3,717,177 bytes raw and 1,454,487 bytes estimated gzip. Main JavaScript was 423,525 / 134,424 bytes raw/gzip, the workspace chunk 227,336 / 67,998 and the PDF renderer 415,345 / 135,270. First mobile samples transferred 315,784 bytes on Overview, 336,432 on the editor and 308,069 on the list across recorded resource requests. Full inventories and samples are in `test-results/performance-before/` and `test-results/performance-after/`.

## Lighthouse and release blockers

The first Lighthouse attempt timed out connecting to Chrome. An audit-only retry launched isolated full Chrome with Playwright, restored the representative ledger and completed five fresh runs per route. Lighthouse simulated mobile at 412 × 823, 4× CPU, 150 ms RTT and 1,638.4 kbps throughput, clearing the HTTP cache while retaining IndexedDB. Final URLs matched every requested route and the inspected screenshots showed the populated app. Reports are in `test-results/lighthouse/`.

| Route | Performance runs | Median (target ≥ 95) | Minimum accessibility (target ≥ 95) |
| --- | --- | ---: | ---: |
| Overview | 85, 87, 88, 87, 87 | 87 | 100 |
| Saved invoice editor | 86, 87, 87, 86, 86 | 86 | 100 |
| Invoice list | 88, 89, 88, 88, 88 | 88 | 100 |

The Overview still misses the 2,500 ms mobile LCP target on both fixtures. Representative mobile search remains slow, and all Lighthouse performance medians miss 95. CLS, sampled Event Timing, Lighthouse accessibility and warm PDF rendering met their lab targets. The performance misses require resolution or an explicit release exception. Spoken screen-reader review and user PDF visual acceptance remain open.
