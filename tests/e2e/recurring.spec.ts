import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const customer = 'Example Moon Co.';

async function setup(page: Page) {
  await page.clock.setFixedTime(new Date('2026-03-05T10:00:00Z'));
  await page.goto('./#/settings');
  await page.getByLabel('Business name').fill('Example Orbit Studio');
  await page.getByLabel('Time zone').fill('Africa/Johannesburg');
  await page.getByRole('button', { name: 'Create business' }).click();
  await expect(page.getByText('Business created.')).toBeVisible();
  await page.getByRole('link', { name: 'Customers', exact: true }).click();
  await page.getByRole('link', { name: 'Add customer' }).click();
  await page.getByLabel(/Customer name/).fill(customer);
  await page.getByRole('button', { name: 'Create customer' }).click();
  await expect(page.getByRole('heading', { name: customer })).toBeVisible();
}

async function newPlan(
  page: Page,
  description: string,
  cadence: string,
  start: string,
) {
  await page.getByRole('link', { name: 'Recurring', exact: true }).click();
  await page.getByRole('link', { name: 'New billing plan' }).click();
  await page.getByRole('button', { name: 'Choose customer' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: customer })
    .click();
  await page.getByLabel('Billing description').fill(description);
  await page.getByLabel('Charge per period').fill('60');
  await page.getByLabel('Billing cadence').selectOption(cadence);
  await page.getByLabel('First period start').fill(start);
}

async function original(page: Page, filename: RegExp, inspectionPath?: string) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download original PDF' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(filename);
  if (inspectionPath) await file.saveAs(inspectionPath);
  const bytes = await readFile((await file.path())!);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  return bytes;
}

test('reconciles month-end billing and preserves recurring documents through corrections', async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await setup(page);
  const description = 'Fictional monthly hosting';
  await newPlan(page, description, 'monthly', '2026-01-31');
  await page.getByLabel('Payment due rule').selectOption('fixed_day');
  await page.getByRole('button', { name: 'Create billing plan' }).click();
  await expect(page.getByRole('heading', { name: description })).toBeVisible();
  const planUrl = page.url();
  const periods = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Billing periods' }) });
  const january = page.getByRole('checkbox', {
    name: 'Select period 2026-01-31',
  });
  const february = page.getByRole('checkbox', {
    name: 'Select period 2026-02-28',
  });
  const march = page.getByRole('checkbox', {
    name: 'Select period 2026-03-31',
  });
  await expect(
    page.getByText('Due 2026-02-28 · overdue', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Due 2026-03-31 · upcoming · Projected', { exact: true }),
  ).toBeVisible();

  await page.setViewportSize({ width: 320, height: 780 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBe(320);
  await january.check();
  await march.check();
  await page.getByRole('button', { name: 'Record payment (2)' }).click();
  await page.getByLabel('Reference (optional)').fill('EXAMPLE-ORBIT');
  await page.getByRole('button', { name: 'Review payment' }).click();
  const paymentReview = page.getByRole('dialog', {
    name: 'Confirm received payment',
  });
  await expect(paymentReview.getByRole('listitem')).toHaveCount(2);
  await expect(paymentReview.getByRole('listitem').first()).toContainText(
    '2026-01-31 – 2026-02-27',
  );
  await expect(paymentReview.getByRole('listitem').last()).toContainText(
    '2026-03-31 – 2026-04-29',
  );
  await expect(paymentReview.getByText(/R\s*120[,.]00/)).toBeVisible();
  await paymentReview
    .getByRole('checkbox', { name: /payment was received/ })
    .check();
  await paymentReview
    .getByRole('button', { name: 'Confirm and generate receipt' })
    .click();
  const receiptName = /^rct_2026_001_example_moon_co_2026_01_to_2026_03\.pdf$/;
  const receipt = await original(
    page,
    receiptName,
    info.outputPath('fictional-recurring-receipt.pdf'),
  );
  const paymentUrl = page.url();
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto(planUrl);
  await expect(january).toBeDisabled();
  await expect(february).toBeEnabled();
  await expect(march).toBeDisabled();
  await page
    .getByRole('link', { name: 'Create invoice draft' })
    .first()
    .click();
  await expect(page.getByText(/Already settled/)).toBeVisible();
  await page.getByRole('button', { name: 'Save period draft' }).click();
  await page.getByRole('button', { name: 'Review saved draft' }).click();
  const invoiceReview = page.getByRole('dialog', {
    name: 'Review saved draft',
  });
  const summary = invoiceReview.getByRole('region', {
    name: 'Invoice document summary',
  });
  await expect(summary.getByText('2026-01-31', { exact: true })).toBeVisible();
  await expect(
    summary
      .locator('dt')
      .filter({ hasText: 'Due at issuance' })
      .locator('+ dd'),
  ).toHaveText('ZAR 0,00');
  await invoiceReview
    .getByRole('checkbox', { name: /approve issuing/ })
    .check();
  await invoiceReview.getByRole('button', { name: 'Issue invoice' }).click();
  await expect(invoiceReview).toBeHidden();
  const invoiceName = /^inv_2026_001_example_moon_co_2026_01\.pdf$/;
  const invoice = await original(page, invoiceName);
  await page.getByRole('button', { name: 'Cancel invoice' }).click();
  const cancellation = page.getByRole('dialog', {
    name: 'Cancel this invoice?',
  });
  await cancellation.getByLabel('Reason').fill('Fictional invoice correction');
  await cancellation.getByRole('button', { name: 'Cancel invoice' }).click();
  await expect(cancellation).toBeHidden();
  expect(await original(page, invoiceName)).toEqual(invoice);
  await page.getByRole('link', { name: 'View billing plan' }).click();
  await expect(january).toBeDisabled();
  await page.getByRole('link', { name: 'Invoice history' }).click();
  await expect(page.getByText(/inv_2026_001_example_moon_co/)).toBeVisible();
  await page.goto(planUrl);
  await page.getByRole('link', { name: 'Payments and receipts' }).click();
  await expect(
    page.getByRole('link', { name: customer, exact: true }),
  ).toHaveCount(1);

  await page.goto(planUrl);
  await page.getByRole('button', { name: 'Change future price' }).click();
  const price = page.getByRole('dialog', { name: /future price/i });
  await price.getByLabel('Effective period start').fill('2026-04-30');
  await price.getByLabel('New charge per period').fill('80');
  await price.getByRole('button', { name: 'Confirm change' }).click();
  await expect(page.getByText('Future price saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Pause plan' }).click();
  await page
    .getByRole('dialog', { name: 'Pause billing plan?' })
    .getByRole('button', { name: 'Confirm change' })
    .click();
  await expect(
    page.getByText('paused · monthly · Start 2026-01-31'),
  ).toBeVisible();
  await expect(march).toBeVisible();
  await expect(
    page.getByRole('checkbox', { name: 'Select period 2026-04-30' }),
  ).toHaveCount(0);

  await page.goto(paymentUrl);
  await page.getByRole('button', { name: 'Reverse payment' }).click();
  const reversal = page.getByRole('dialog', { name: 'Reverse this payment?' });
  await reversal.getByLabel('Reason').fill('Fictional payment correction');
  await reversal.getByRole('button', { name: 'Confirm full reversal' }).click();
  await expect(page.getByText('Payment reversed in the ledger.')).toBeVisible();
  expect(await original(page, receiptName)).toEqual(receipt);
  await page.clock.setFixedTime(new Date('2026-04-10T10:00:00Z'));
  await page.goto(planUrl);
  await page.reload();
  await expect(january).toBeEnabled();
  await expect(march).toBeEnabled();
  await expect(
    page.getByText('Some billing periods still need reconciliation.'),
  ).toHaveCount(0);
  await expect(
    page.getByText('Due 2026-03-31 · overdue', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Resume plan' }).click();
  await page
    .getByRole('dialog', { name: 'Resume billing plan?' })
    .getByRole('button', { name: 'Confirm change' })
    .click();
  const april = page.getByRole('checkbox', {
    name: 'Select period 2026-04-30',
  });
  await expect(april).toBeEnabled();
  await expect(periods.getByText(/R\s*80[,.]00/).first()).toBeVisible();
  await page
    .getByRole('button', { name: 'Cancel period', exact: true })
    .first()
    .click();
  const periodCancellation = page.getByRole('dialog', {
    name: 'Cancel billing period?',
  });
  await periodCancellation
    .getByLabel('Reason')
    .fill('Fictional period correction');
  await periodCancellation
    .getByRole('button', { name: 'Confirm change' })
    .click();
  await expect(
    page.getByText('Due 2026-01-31 · cancelled', { exact: true }),
  ).toBeVisible();
});

test('creates weekly, quarterly and annual plans and reconciles newly due periods on open', async ({
  page,
}) => {
  await setup(page);
  await newPlan(page, 'Fictional weekly plan', 'weekly', '2026-03-09');
  await page.getByLabel('Last eligible start (optional)').fill('2026-03-16');
  await page.getByLabel('Payment due rule').selectOption('fixed_day');
  await page.getByLabel('Due weekday').selectOption('1');
  await page.getByRole('button', { name: 'Create billing plan' }).click();
  await expect(
    page.getByText('Due 2026-03-09 · upcoming · Projected'),
  ).toBeVisible();
  const weekly = page.url();

  await newPlan(page, 'Fictional quarterly plan', 'quarterly', '2026-01-31');
  await page.getByRole('button', { name: 'Create billing plan' }).click();
  await expect(
    page.getByRole('checkbox', { name: 'Select period 2026-04-30' }),
  ).toBeVisible();

  await newPlan(page, 'Fictional annual plan', 'annual', '2024-02-29');
  await page.getByRole('button', { name: 'Create billing plan' }).click();
  await expect(
    page.getByRole('checkbox', { name: 'Select period 2028-02-29' }),
  ).toBeVisible();

  await page.clock.setFixedTime(new Date('2026-03-16T10:00:00Z'));
  await page.goto(weekly);
  await page.reload();
  await expect(
    page.getByText('Due 2026-03-09 · overdue', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Due 2026-03-16 · open', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Cancel period', exact: true }),
  ).toHaveCount(2);
  await expect(
    page.getByRole('checkbox', { name: 'Select period 2026-03-23' }),
  ).toHaveCount(0);
});
