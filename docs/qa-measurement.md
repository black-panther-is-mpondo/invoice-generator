# Local QA measurements

Run in a clean working tree with fictional data only, plugged in, no other heavy tasks. Record exact hardware, Windows version, Node/npm, Playwright/browser versions and power mode. Do not point QA tools at the production origin or personal browser profile.

## Commands

After npm run check produces dist, run npx playwright test for Chromium without another build. Run npm run test:ledger:browser. Install additional pinned browser binaries using npx playwright install firefox webkit and run npm run test:e2e:matrix. These two engines are opt-in; the normal Chromium development command remains unchanged. A missing engine or environment limitation is a skip, not a pass.

Run npm run test:performance. This starts the existing isolated ledger harness and static production preview, generates two fictional ledgers through actual operation contracts, exports with the real backup adapter and restores into fresh Playwright contexts. The larger fixture is 250 customers, 999 issued invoices plus one draft, 120 reconciled periods and payments on every third bulk invoice. All fixture amounts/dates are fixed; IDs are isolated. Bulk PDF bytes are tiny synthetic storage fixtures, not actual customer-facing documents. Real renderer uses a two-line fictional invoice and 240x100 sample logo; 20 warm renders, cold module import, cold first generation and finalise time recorded separately. Real PDF appearance checks use the real renderer, never synthetic files. The harness is outside the production build.

Each route (Overview, saved invoice editor and invoice list) has five fresh document navigations per profile and fixture. Desktop 1366x768 unthrottled; mobile 390x844, CPU 4x and CDP network 150ms latency, 1.6 Mbps down / 750 kbps up. Cache disabled and cleared; ledger already seeded. Record p75 LCP and CLS session window, navigation-to-ready and scripted action-to-result elapsed times, and max observed Event Timing interaction duration per run. Evaluate p75 across runs. Event Timing samples a few real interactions. Entries below threshold may be absent and null means unavailable. Production INP needs field evidence. List search verifies the matching customer. The isolated fixture also records five unthrottled adapter-level report, first-page and selective-list reads and checks exact report totals against independent fictional expectations. Evaluate evidence against [the testing strategy](testing-strategy.md). Browser resource sizes include actual transfers. The raw/gzip dist inventory estimates compressed sizes independently of the server.

## Lighthouse

For optional Lighthouse evidence, install a compatible **pinned** Lighthouse CLI in a separate local tooling folder (not the application dependency tree). Use a supported full Chrome/Chromium executable. Record its exact version. In PowerShell set the absolute paths to the installed Lighthouse CLI JS entry (usually node_modules/lighthouse/cli/index.js) and browser executable:

```powershell
$env:QA_LIGHTHOUSE_CLI = 'C:\qa-tools\node_modules\lighthouse\cli\index.js'
$env:QA_CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
npm run test:performance
```

When configured, the representative run launches a new temporary browser profile, restores its fictional backup, clears cache between five mobile Lighthouse runs on each route and retains IndexedDB via --disable-storage-reset. Reports include pinned tool version, settings, median performance and minimum accessibility. The runner never connects to an existing user browser. Confirm reports audited the intended loaded app, not a setup or error screen. If tooling or execution is unavailable, record why and mark Lighthouse unverified. Avoid repeating the full suite simply to chase a score; use equivalent targeted measurements after meaningful changes.

For a targeted mobile Overview comparison, set `$env:QA_MOBILE_OVERVIEW_ONLY = '1'` and run `npm run test:performance -- --grep representative --output test-results/performance-after`. Keep the original output directory for comparison. Clear the environment flag for the full route and profile matrix.

To rerun only the audits with the representative ledger, keep the two Lighthouse paths set, set `$env:QA_LIGHTHOUSE_ONLY = '1'`, and run `npm run test:performance -- --grep representative --output test-results/lighthouse`. Clear the flag to resume navigation measurements.

Raw metrics and reports are saved under `test-results/performance/` and attached to the Playwright results. Keep screenshots, backup bundles and detailed traces local. Track the concise results document with the measured targets and blockers.

## Hosted measurements

Hosted verification is authorised. The implementation-branch workflow reuses one production build for browser checks and an explicitly requested benchmark job. A commit containing `[benchmark]` requests the full isolated benchmark and Lighthouse suite. The Linux hosted runner is a separate measurement environment; compare future runs under the same runner class, recorded CPU/browser versions and profiles, not directly with the Windows laptop baseline. Host variance and missing results must be recorded. Manual Safari and spoken screen-reader checks remain separate. No hosted workflow may deploy or access private financial records.
