import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const logo = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
const customer = 'Example Backup Customer';
const storage = './#/settings/storage';
test.use({ actionTimeout: 7_000 });

test('restores original documents in a fresh profile and recovers numbering at 320px', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90_000);
  async function download(source: Page, button: string, filename: string) {
    const control = source.getByRole('button', { name: button, exact: true });
    await expect(control).toBeVisible();
    const [file] = await Promise.all([
      source.waitForEvent('download', { timeout: 10_000 }),
      control.click(),
    ]);
    const path = info.outputPath(filename);
    await file.saveAs(path);
    return {
      path,
      name: file.suggestedFilename(),
      bytes: await readFile(path),
    };
  }
  async function payment(source: Page, amount: string) {
    await source.goto('./#/receipts');
    await source.getByRole('link', { name: 'Standalone payment' }).click();
    await source.getByRole('button', { name: customer }).click();
    await source.getByLabel('Amount received').fill(amount);
    await source
      .getByLabel('Payment purpose')
      .fill('Fictional backup verification');
    await source.getByRole('button', { name: 'Review payment' }).click();
    const dialog = source.getByRole('dialog', {
      name: 'Confirm received payment',
    });
    await dialog
      .getByRole('checkbox', { name: /payment was received/ })
      .check();
    return dialog;
  }

  await page.goto('./#/settings');
  await page.getByLabel('Business name').fill('Example Backup Studio');
  await page.getByLabel('Time zone').fill('Africa/Johannesburg');
  await page.getByRole('button', { name: 'Create business' }).click();
  await expect(
    page.getByText('Business created.', { exact: true }),
  ).toBeVisible();
  await page.goto('./#/customers/new');
  await page.getByLabel(/Customer name/).fill(customer);
  await page.getByRole('button', { name: 'Create customer' }).click();
  await expect(page.getByRole('heading', { name: customer })).toBeVisible();
  const first = await payment(page, '120.25');
  await first
    .getByRole('button', { name: 'Confirm and generate receipt' })
    .click();
  const original = await download(
    page,
    'Download original PDF',
    'original.pdf',
  );
  const receiptUrl = page.url();
  expect(original.bytes.subarray(0, 5).toString()).toBe('%PDF-');

  await page.goto('./#/settings/business');
  await page.getByLabel('Logo file').setInputFiles({
    name: 'fixture.png',
    mimeType: 'image/png',
    buffer: logo,
  });
  await page.getByRole('button', { name: 'Upload logo' }).click();
  await expect(
    page.getByRole('img', { name: 'Current business logo' }),
  ).toBeVisible();
  await page.goto(storage);
  const file = await download(page, 'Export backup', 'backup.json');
  const manifest = JSON.parse(file.bytes.toString()).manifest as {
    mime: string;
    base64: string;
  }[];
  expect(
    Buffer.from(
      manifest.find((asset) => asset.mime === 'image/png')!.base64,
      'base64',
    ),
  ).toEqual(logo);

  const context = await browser.newContext({
    baseURL: page.url().split('#')[0],
    viewport: { width: 320, height: 720 },
  });
  try {
    const clean = await context.newPage();
    await clean.goto(storage);
    await clean
      .getByLabel('Backup or reviewed legacy migration JSON file')
      .setInputFiles(file.path);
    await clean
      .getByRole('button', { name: 'Validate and review backup' })
      .click();
    await expect(
      clean.getByText('Destination: Empty browser storage'),
    ).toBeVisible();
    await expect(clean.getByText(/Original assets: 2/)).toBeVisible();
    expect(
      await clean.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
    const restore = clean.getByRole('button', {
      name: 'Restore reviewed backup',
    });
    await expect(restore).toBeDisabled();
    await clean.getByRole('checkbox', { name: /restoring replaces/ }).check();
    await restore.click();
    await expect(
      clean.getByRole('heading', { name: 'Recover document numbering' }),
    ).toBeVisible();
    const reexported = await download(
      clean,
      'Export backup',
      'restored-backup.json',
    );
    expect(JSON.parse(reexported.bytes.toString()).manifest).toEqual(manifest);
    await clean.goto(receiptUrl);
    const restored = await download(
      clean,
      'Download original PDF',
      'restored.pdf',
    );
    expect(restored.name).toBe(original.name);
    expect(restored.bytes).toEqual(original.bytes);

    const second = await payment(clean, '200.00');
    await second
      .getByRole('button', { name: 'Confirm and generate receipt' })
      .click();
    await expect(clean.getByText(/numbering is locked/i)).toBeVisible();
    const secondUrl = clean.url();
    await clean.goto(storage);
    const year = /rct_(\d{4})_/.exec(original.name)![1];
    await expect(clean.getByText(`receipt ${year}: Next 2`)).toBeVisible();
    const staleTab = await context.newPage();
    await staleTab.goto(storage);
    await expect(staleTab.getByText(`receipt ${year}: Next 2`)).toBeVisible();
    await clean
      .getByLabel(/Reconciled next-number floors/)
      .fill(`receipt ${year} 25`);
    await clean
      .getByRole('checkbox', { name: /reconciled every affected/ })
      .check();
    await clean.getByRole('button', { name: 'Unlock numbering' }).click();
    await expect(
      staleTab.getByRole('button', { name: 'Reload page' }),
    ).toBeVisible();
    await expect(
      clean.getByRole('heading', { name: 'Recover document numbering' }),
    ).toHaveCount(0);
    await clean.goto(secondUrl);
    await clean.getByRole('button', { name: 'Generate receipt' }).click();
    expect(
      (await download(clean, 'Download original PDF', 'recovered.pdf')).name,
    ).toContain('_025_');
  } finally {
    await context.close();
  }
});
