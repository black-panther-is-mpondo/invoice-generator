import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('recovers a standalone receipt after reload and reviews duplicates', async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const customer = 'Example Lantern Co.';
  await page.goto('./#/settings');
  await page.getByLabel('Business name').fill('Example Paper Studio');
  await page.getByLabel('Time zone').fill('Africa/Johannesburg');
  await page.getByRole('button', { name: 'Create business' }).click();
  await expect(
    page.getByText('Business created.', { exact: true }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Customers', exact: true }).click();
  await page.getByRole('link', { name: 'Add customer' }).click();
  await page.getByLabel(/Customer name/).fill(customer);
  await page.getByRole('button', { name: 'Create customer' }).click();
  await expect(page.getByRole('heading', { name: customer })).toBeVisible();
  await page.getByRole('link', { name: 'Receipts', exact: true }).click();

  async function review() {
    await page.getByRole('link', { name: 'Standalone payment' }).click();
    await page.getByRole('button', { name: customer }).click();
    await page.getByLabel('Amount received').fill('120.25');
    await page.getByLabel('Payment purpose').fill('Fictional layout work');
    await page.getByLabel('Reference (optional)').fill('EXAMPLE-09');
    await page.getByRole('button', { name: 'Review payment' }).click();
    const dialog = page.getByRole('dialog', {
      name: 'Confirm received payment',
    });
    await dialog
      .getByRole('checkbox', { name: /payment was received/ })
      .check();
    return dialog;
  }

  const fonts = '**/fonts/SourceSans3-Regular.ttf';
  await page.route(fonts, (route) => route.abort());
  const first = await review();
  await first
    .getByRole('button', { name: 'Confirm and generate receipt' })
    .click();
  const receipt = page.getByText(/^rct_\d+_001_example_lantern_co · /);
  await expect(receipt).toContainText('PDF pending');
  const originalPaymentUrl = page.url();
  await page.unroute(fonts);
  await page.reload();
  await expect(receipt).toContainText('PDF pending');
  await page.getByRole('button', { name: 'Retry PDF' }).click();
  await expect(receipt).toContainText('Issued');

  async function download(name: string) {
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download original PDF' }).click();
    const file = await pending;
    expect(file.suggestedFilename()).toMatch(
      /^rct_\d+_001_example_lantern_co\.pdf$/,
    );
    const path = testInfo.outputPath(name);
    await file.saveAs(path);
    return readFile(path);
  }
  const original = await download('receipt-issued.pdf');
  expect(original.subarray(0, 5).toString()).toBe('%PDF-');
  await page.getByRole('link', { name: 'Back to receipts' }).click();
  await expect(page.getByRole('link', { name: customer })).toHaveCount(1);
  const duplicate = await review();
  await expect(
    duplicate.getByText('Possible duplicate payments'),
  ).toBeVisible();
  const confirm = duplicate.getByRole('button', {
    name: 'Confirm payment only',
  });
  await expect(confirm).toBeDisabled();
  await duplicate.getByRole('checkbox', { name: /separate transfers/ }).check();
  await confirm.click();
  await expect(page.getByText('No receipt has been issued.')).toBeVisible();
  await page.goto(originalPaymentUrl);
  await page.getByRole('button', { name: 'Reverse payment' }).click();
  const reversal = page.getByRole('dialog', { name: 'Reverse this payment?' });
  await reversal.getByLabel('Reason').fill('Fictional bookkeeping correction');
  await reversal.getByRole('button', { name: 'Confirm full reversal' }).click();
  await expect(page.getByText('Payment reversed in the ledger.')).toBeVisible();
  await page.reload();
  await expect(
    page.getByText('Fictional bookkeeping correction'),
  ).toBeVisible();
  expect(await download('receipt-reversed.pdf')).toEqual(original);
  await page.getByRole('link', { name: 'Back to receipts' }).click();
  await expect(page.getByRole('link', { name: customer })).toHaveCount(2);
  await expect(page.getByRole('cell', { name: /Reversed/ })).toHaveCount(1);
});
