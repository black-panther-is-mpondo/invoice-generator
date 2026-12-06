import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { cpus, platform, release, totalmem } from 'node:os';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type {} from '../ledger-browser/harness/qa';
import { lighthouseEvidence } from './lighthouse';

const mobileOverviewOnly = process.env.QA_MOBILE_OVERVIEW_ONLY === '1';
const lighthouseOnly = process.env.QA_LIGHTHOUSE_ONLY === '1';
const profiles = mobileOverviewOnly
  ? (['mobile'] as const)
  : (['desktop', 'mobile'] as const);
const routes = mobileOverviewOnly
  ? (['overview'] as const)
  : (['overview', 'editor', 'list'] as const);

type Sample = {
  lcp: number | null;
  cls: number | null;
  interactionMs: number | null;
  interactionCount: number;
  interactionReadyMs: number;
  readyMs: number;
  resources: { name: string; transferSize: number; encodedBodySize: number }[];
};
declare global {
  interface Window {
    qaMetrics: () => Omit<
      Sample,
      'readyMs' | 'interactionReadyMs' | 'resources'
    >;
  }
}

function instrument() {
  let lcp: number | null = null;
  let cls: number | null = null;
  let sessionStart = 0;
  let previousShift = 0;
  let sessionScore = 0;
  const interactions = new Map<number, number>();
  function watch(
    type: string,
    consume: (entries: PerformanceEntry[]) => void,
    options: Record<string, unknown> = {},
  ) {
    if (!PerformanceObserver.supportedEntryTypes.includes(type)) return;
    try {
      const observer = new PerformanceObserver((list) =>
        consume(list.getEntries()),
      );
      observer.observe({ type, buffered: true, ...options });
    } catch {
      /* Unsupported metric stays null. */
    }
  }
  watch('largest-contentful-paint', (entries) => {
    for (const entry of entries) lcp = entry.startTime;
  });
  if (PerformanceObserver.supportedEntryTypes.includes('layout-shift')) cls = 0;
  watch('layout-shift', (entries) => {
    for (const entry of entries) {
      const shift = entry as PerformanceEntry & {
        hadRecentInput: boolean;
        value: number;
      };
      if (shift.hadRecentInput) continue;
      if (
        shift.startTime - previousShift > 1000 ||
        shift.startTime - sessionStart > 5000 ||
        sessionScore === 0
      ) {
        sessionStart = shift.startTime;
        sessionScore = 0;
      }
      sessionScore += shift.value;
      previousShift = shift.startTime;
      cls = Math.max(cls ?? 0, sessionScore);
    }
  });
  watch(
    'event',
    (entries) => {
      for (const entry of entries) {
        const event = entry as PerformanceEntry & { interactionId?: number };
        if (event.interactionId)
          interactions.set(
            event.interactionId,
            Math.max(
              interactions.get(event.interactionId) ?? 0,
              event.duration,
            ),
          );
      }
    },
    { durationThreshold: 16 },
  );
  window.qaMetrics = () => ({
    lcp,
    cls,
    interactionMs: interactions.size
      ? Math.max(...interactions.values())
      : null,
    interactionCount: interactions.size,
  });
}
function p75(values: (number | null)[]) {
  const valid = values
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b);
  return valid.length === values.length && valid.length
    ? (valid[Math.ceil(valid.length * 0.75) - 1] ?? null)
    : null;
}
async function inventory(
  directory: string,
): Promise<{ path: string; bytes: number; gzipBytes: number }[]> {
  const results: { path: string; bytes: number; gzipBytes: number }[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) results.push(...(await inventory(path)));
    else {
      const bytes = await readFile(path);
      results.push({
        path: path.replaceAll('\\', '/'),
        bytes: bytes.length,
        gzipBytes: gzipSync(bytes).length,
      });
    }
  }
  return results.sort((a, b) => b.bytes - a.bytes);
}
async function interact(
  page: Page,
  route: 'overview' | 'editor' | 'list',
  customerCount: number,
) {
  if (route === 'overview') {
    await page.getByLabel('From', { exact: true }).fill('2025-07-01');
    await page.getByLabel('Through', { exact: true }).fill('2026-06-30');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await expect(page.getByText(/2025-07-01 to 2026-06-30/)).toBeVisible({
      timeout: 45_000,
    });
  } else if (route === 'list') {
    const customer =
      'Example Customer ' + String(customerCount).padStart(3, '0');
    await page.getByLabel('Search invoices').pressSequentially(customer);
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await expect(page.locator('tbody').getByRole('link').first()).toHaveText(
      customer,
      { timeout: 45_000 },
    );
    const names = await page
      .locator('tbody')
      .getByRole('link')
      .allTextContents();
    expect(names.every((name) => name === customer)).toBe(true);
  } else {
    const description = page.getByLabel('Description for line 1');
    await description.click();
    await description.press('End');
    await description.pressSequentially(' QA');
    const preview = page.getByRole('button', { name: 'Preview', exact: true });
    if (await preview.isVisible()) await preview.click();
    else await page.getByRole('button', { name: 'Add line' }).click();
  }
}

for (const size of ['small', 'representative'] as const) {
  test(
    'measures production on ' + size + ' fictional ledger',
    async ({ browser }, info) => {
      test.skip(
        lighthouseOnly && size !== 'representative',
        'Lighthouse uses the representative ledger',
      );
      if (
        lighthouseOnly &&
        (!process.env.QA_LIGHTHOUSE_CLI || !process.env.QA_CHROME_PATH)
      )
        throw new Error(
          'Set QA_LIGHTHOUSE_CLI and QA_CHROME_PATH for a Lighthouse-only run.',
        );
      if (process.env.QA_LIGHTHOUSE_CLI && size === 'representative')
        test.setTimeout(1_800_000);
      const fixtureContext = await browser.newContext();
      const fixturePage = await fixtureContext.newPage();
      let seed: Awaited<ReturnType<Window['makeQaFixture']>>;
      try {
        await fixturePage.goto('http://127.0.0.1:4175/qa.html');
        await fixturePage.waitForFunction(() => Boolean(window.makeQaFixture));
        seed = await fixturePage.evaluate(
          (size) => window.makeQaFixture(size),
          size,
        );
      } finally {
        await fixtureContext.close();
      }
      const { backup, ...seedEvidence } = seed;
      async function runLighthouse() {
        const lighthouse = await lighthouseEvidence(
          backup,
          seed.draftId,
          info,
          mobileOverviewOnly,
        );
        const lighthousePath = info.outputPath('qa-lighthouse.json');
        await writeFile(lighthousePath, JSON.stringify(lighthouse, null, 2));
        await info.attach('qa-lighthouse', {
          path: lighthousePath,
          contentType: 'application/json',
        });
        console.log(JSON.stringify(lighthouse));
      }
      if (lighthouseOnly) {
        await runLighthouse();
        return;
      }
      const context = await browser.newContext({
        baseURL: 'http://127.0.0.1:4174/invoice-generator/',
      });
      const results: Record<
        string,
        {
          samples: Sample[];
          lcpP75: number | null;
          clsP75: number | null;
          scriptedInteractionP75: number | null;
        }
      > = {};
      let restoreMs: number;
      try {
        const setup = await context.newPage();
        await setup.goto('./#/settings/storage');
        const start = Date.now();
        await setup
          .getByLabel('Backup or reviewed legacy migration JSON file')
          .setInputFiles({
            name: 'fictional-qa.json',
            mimeType: 'application/json',
            buffer: Buffer.from(backup),
          });
        await setup
          .getByRole('button', { name: 'Validate and review backup' })
          .click();
        await expect(
          setup.getByText('Destination: Empty browser storage'),
        ).toBeVisible({ timeout: 120_000 });
        await setup
          .getByRole('checkbox', { name: /restoring replaces/ })
          .check();
        await setup
          .getByRole('button', { name: 'Restore reviewed backup' })
          .click();
        await expect(
          setup.getByRole('heading', { name: 'Recover document numbering' }),
        ).toBeVisible({ timeout: 120_000 });
        restoreMs = Date.now() - start;
        await setup.close();
        await context.addInitScript(instrument);
        for (const profile of profiles) {
          for (const route of routes) {
            const samples: Sample[] = [];
            for (let run = 0; run < 5; run++) {
              const page = await context.newPage();
              try {
                await page.setViewportSize(
                  profile === 'desktop'
                    ? { width: 1366, height: 768 }
                    : { width: 390, height: 844 },
                );
                const cdp = await context.newCDPSession(page);
                await cdp.send('Network.enable');
                await cdp.send('Network.clearBrowserCache');
                await cdp.send('Network.setCacheDisabled', {
                  cacheDisabled: true,
                });
                if (profile === 'mobile') {
                  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
                  await cdp.send('Network.emulateNetworkConditions', {
                    offline: false,
                    latency: 150,
                    downloadThroughput: 1_600_000 / 8,
                    uploadThroughput: 750_000 / 8,
                  });
                }
                const errors: string[] = [];
                const foreignOrigins = new Set<string>();
                page.on('pageerror', (error) => errors.push(error.message));
                page.on('request', (request) => {
                  const url = new URL(request.url());
                  if (
                    (url.protocol === 'http:' || url.protocol === 'https:') &&
                    url.origin !== 'http://127.0.0.1:4174'
                  )
                    foreignOrigins.add(url.origin);
                });
                const start = Date.now();
                await page.goto(
                  route === 'overview'
                    ? './#/'
                    : route === 'list'
                      ? './#/invoices'
                      : './#/invoices/' + seed.draftId + '/edit',
                );
                if (route === 'overview')
                  await expect(
                    page.getByRole('heading', { name: 'Financial summary' }),
                  ).toBeVisible({ timeout: 90_000 });
                else if (route === 'list')
                  await expect(
                    page.locator('tbody').getByRole('link').first(),
                  ).toBeVisible({ timeout: 90_000 });
                else
                  await expect(
                    page
                      .locator('#invoice-editor')
                      .getByLabel('Description for line 1'),
                  ).toHaveValue('Fictional design', { timeout: 90_000 });
                await page.evaluate(() =>
                  document.fonts.ready.then(() => undefined),
                );
                const readyMs = Date.now() - start;
                // No input before recording cold navigation LCP.
                await page.waitForTimeout(750);
                const before = await page.evaluate(() => window.qaMetrics());
                const interactionStart = Date.now();
                await interact(page, route, seed.counts.customers);
                const interactionReadyMs = Date.now() - interactionStart;
                await page.waitForTimeout(500);
                const after = await page.evaluate(() => window.qaMetrics());
                const resources = await page.evaluate(() =>
                  performance.getEntriesByType('resource').map((entry) => {
                    const resource = entry as PerformanceResourceTiming;
                    return {
                      name: new URL(resource.name).pathname,
                      transferSize: resource.transferSize,
                      encodedBodySize: resource.encodedBodySize,
                    };
                  }),
                );
                samples.push({
                  ...after,
                  lcp: before.lcp,
                  readyMs,
                  interactionReadyMs,
                  resources,
                });
                expect(
                  await page.evaluate(
                    () =>
                      document.documentElement.scrollWidth <=
                      document.documentElement.clientWidth,
                  ),
                ).toBe(true);
                expect(errors).toEqual([]);
                expect([...foreignOrigins]).toEqual([]);
              } finally {
                await page.close();
              }
            }
            results[profile + '-' + route] = {
              samples,
              lcpP75: p75(samples.map((s) => s.lcp)),
              clsP75: p75(samples.map((s) => s.cls)),
              scriptedInteractionP75: p75(samples.map((s) => s.interactionMs)),
            };
            await writeFile(
              info.outputPath('qa-navigation.json'),
              JSON.stringify(results, null, 2),
            );
          }
        }
      } finally {
        await context.close();
      }
      const evidence = {
        fixture: seedEvidence,
        restoreMs,
        environment: {
          os: platform(),
          release: release(),
          cpu: cpus()[0]?.model,
          logicalCores: cpus().length,
          ramBytes: totalmem(),
          node: process.version,
          browser: browser.version(),
          profile:
            'desktop unthrottled; mobile 390x844, CPU 4x, latency 150ms, 1.6Mbps down/750kbps up; HTTP cache disabled and cleared, existing fictional ledger',
        },
        results,
        build: await inventory('dist'),
      };
      const metricsPath = info.outputPath('qa-metrics-' + size + '.json');
      await writeFile(metricsPath, JSON.stringify(evidence, null, 2));
      await info.attach('qa-metrics-' + size, {
        path: metricsPath,
        contentType: 'application/json',
      });
      console.log(
        JSON.stringify({
          size,
          pdf: seedEvidence.pdf,
          restoreMs,
          metrics: Object.fromEntries(
            Object.entries(results).map(
              ([key, { lcpP75, clsP75, scriptedInteractionP75 }]) => [
                key,
                { lcpP75, clsP75, scriptedInteractionP75 },
              ],
            ),
          ),
        }),
      );
      if (size === 'representative') await runLighthouse();
    },
  );
}
