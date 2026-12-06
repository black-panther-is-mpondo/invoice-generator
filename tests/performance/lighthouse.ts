import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { chromium, expect } from '@playwright/test';
import type { TestInfo } from '@playwright/test';

const origin = 'http://127.0.0.1:4174/invoice-generator/';
type AuditResult = {
  lighthouseVersion: string;
  requestedUrl: string;
  finalDisplayedUrl?: string;
  runtimeError?: unknown;
  categories: {
    performance?: { score: number | null };
    accessibility?: { score: number | null };
  };
  configSettings?: unknown;
};
function median(values: number[]) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
}
async function runCli(cli: string, args: string[]) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      stdio: ['ignore', 'ignore', 'inherit'],
      windowsHide: true,
    });
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error('Lighthouse CLI timed out'));
    }, 120_000);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else reject(new Error('Lighthouse CLI failed with exit ' + code));
    });
  });
}

/** Optional local tool, deliberately not an application dependency. Use a
 * separate full Chromium/Chrome binary and an ephemeral profile; never connect
 * to the user's browser or reset a real ledger. */
export async function lighthouseEvidence(
  backup: string,
  draftId: string,
  info: TestInfo,
  overviewOnly: boolean,
) {
  const cli = process.env.QA_LIGHTHOUSE_CLI;
  const executable = process.env.QA_CHROME_PATH;
  if (!cli && !executable)
    return {
      status: 'not run',
      reason: 'Set QA_LIGHTHOUSE_CLI and QA_CHROME_PATH to pinned local tools.',
    } as const;
  if (!cli || !executable || !isAbsolute(cli) || !isAbsolute(executable))
    throw new Error('Supply absolute paths to both QA Lighthouse tools.');
  await Promise.all([stat(cli), stat(executable)]);
  const directory = await mkdtemp(
    join(tmpdir(), 'invoice-generator-fictional-qa-'),
  );
  let context:
    Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
  try {
    context = await chromium.launchPersistentContext(directory, {
      executablePath: executable,
      args: [
        '--remote-debugging-address=127.0.0.1',
        '--remote-debugging-port=0',
      ],
    });
    const active = await readFile(
      join(directory, 'DevToolsActivePort'),
      'utf8',
    );
    const port = Number(active.split(/\r?\n/)[0]);
    if (!Number.isInteger(port) || port <= 0)
      throw new Error('QA Chrome did not expose a debugging port.');
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(origin + '#/settings/storage');
    await page
      .getByLabel('Backup or reviewed legacy migration JSON file')
      .setInputFiles({
        name: 'fictional-lighthouse.json',
        mimeType: 'application/json',
        buffer: Buffer.from(backup),
      });
    await page
      .getByRole('button', { name: 'Validate and review backup' })
      .click();
    await expect(
      page.getByText('Destination: Empty browser storage'),
    ).toBeVisible({ timeout: 120_000 });
    await page.getByRole('checkbox', { name: /restoring replaces/ }).check();
    await page.getByRole('button', { name: 'Restore reviewed backup' }).click();
    await expect(
      page.getByRole('heading', { name: 'Recover document numbering' }),
    ).toBeVisible({ timeout: 120_000 });
    const session = await context.newCDPSession(page);
    const { product } = await session.send('Browser.getVersion');
    const reports: Record<
      string,
      {
        performance: number[];
        accessibility: number[];
        medianPerformance: number;
        minimumAccessibility: number;
        version: string;
        settings: unknown;
      }
    > = {};
    for (const [route, hash] of [
      ['overview', '#/'],
      ['editor', '#/invoices/' + draftId + '/edit'],
      ['list', '#/invoices'],
    ] as const) {
      if (overviewOnly && route !== 'overview') continue;
      const performance: number[] = [];
      const accessibility: number[] = [];
      let version = '';
      let settings: unknown;
      for (let i = 0; i < 5; i++) {
        await page.goto('about:blank');
        await session.send('Network.enable');
        await session.send('Network.clearBrowserCache');
        const output = info.outputPath(
          'lighthouse-' + route + '-' + (i + 1) + '.json',
        );
        await runCli(cli, [
          origin + hash,
          '--port=' + port,
          '--quiet',
          '--disable-storage-reset',
          '--form-factor=mobile',
          '--throttling-method=simulate',
          '--only-categories=performance,accessibility',
          '--output=json',
          '--output-path=' + output,
        ]);
        const result = JSON.parse(
          await readFile(output, 'utf8'),
        ) as AuditResult;
        if (
          result.runtimeError ||
          result.requestedUrl !== origin + hash ||
          result.finalDisplayedUrl !== origin + hash ||
          result.categories.performance?.score == null ||
          result.categories.accessibility?.score == null
        )
          throw new Error('Incomplete Lighthouse result for ' + route);
        version = result.lighthouseVersion;
        settings = result.configSettings;
        performance.push(Math.round(result.categories.performance.score * 100));
        accessibility.push(
          Math.round(result.categories.accessibility.score * 100),
        );
        await info.attach('lighthouse-' + route + '-' + (i + 1), {
          path: output,
          contentType: 'application/json',
        });
      }
      reports[route] = {
        performance,
        accessibility,
        medianPerformance: median(performance),
        minimumAccessibility: Math.min(...accessibility),
        version,
        settings,
      };
    }
    return {
      status: 'measured',
      browser: product,
      reports,
    } as const;
  } finally {
    await context?.close().catch(() => {});
    await rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 250,
    }).catch(() => {});
  }
}
