import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const client = 'Example Mosaic Co.';
const project = 'Fictional mosaic commission';

async function download(page: Page, filename: RegExp) {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download original PDF' }).click();
  const file = await pending;
  expect(file.suggestedFilename()).toMatch(filename);
  const bytes = await readFile((await file.path())!);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  return bytes;
}

async function openReview(page: Page) {
  await page.getByRole('button', { name: 'Review saved draft' }).click();
  const review = page.getByRole('dialog', { name: 'Review saved draft' });
  await expect(
    review.getByRole('link', { name: /Open draft PDF preview/ }),
  ).toBeVisible();
  await review.getByRole('checkbox', { name: /approve issuing/ }).check();
  return review;
}

async function issue(page: Page, identifier: RegExp) {
  const review = await openReview(page);
  await review.getByRole('button', { name: 'Issue invoice' }).click();
  await expect(review).toBeHidden();
  await expect(page.getByText(identifier).first()).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Record payment' }),
  ).toBeVisible();
}

async function pay(page: Page, reference: string, verifyDate = false) {
  await page.getByRole('link', { name: 'Record payment' }).click();
  await page.getByLabel('Reference (optional)').fill(reference);
  const reviewPayment = page.getByRole('button', { name: 'Review payment' });
  if (verifyDate) {
    const received = page.getByLabel('Received date');
    const today = await received.inputValue();
    await received.fill('9999-12-31');
    await reviewPayment.click();
    expect(
      await received.evaluate(
        (input: HTMLInputElement) => input.validity.rangeOverflow,
      ),
    ).toBe(true);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await received.fill(today);
  }
  await reviewPayment.click();
  const confirmation = page.getByRole('dialog', {
    name: 'Confirm received payment',
  });
  await confirmation
    .getByRole('checkbox', { name: /payment was received/ })
    .check();
  await confirmation
    .getByRole('button', { name: 'Confirm and generate receipt' })
    .click();
  await expect(
    page.getByRole('button', { name: 'Download original PDF' }),
  ).toBeVisible();
  return page.url();
}

test('issues, settles, corrects and replaces staged billing in Chromium', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await page.goto('./#/settings');
  await page.getByLabel('Business name').fill('Example Tile Studio');
  await page.getByLabel('Time zone').fill('Africa/Johannesburg');
  await page.getByRole('button', { name: 'Create business' }).click();
  await expect(
    page.getByText('Business created.', { exact: true }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Customers', exact: true }).click();
  await page.getByRole('link', { name: 'Add customer' }).click();
  await page.getByLabel(/Customer name/).fill(client);
  await page.getByRole('button', { name: 'Create customer' }).click();
  await expect(page.getByRole('heading', { name: client })).toBeVisible();

  await page.getByRole('link', { name: 'Invoices', exact: true }).click();
  await page.getByRole('link', { name: 'Projects', exact: true }).click();
  await page.getByRole('link', { name: 'New project' }).click();
  await page.getByRole('button', { name: 'Choose customer' }).click();
  await page.getByRole('dialog').getByRole('button', { name: client }).click();
  await page.getByLabel('Project description').fill(project);
  await page.getByLabel('Agreed project total').fill('400.01');
  await page.getByLabel('Deposit percentage').fill('30');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { name: project })).toBeVisible();
  const projectUrl = page.url();
  const gate = page.getByText(/fully settle the deposit to unlock/);
  await expect(gate).toBeVisible();
  await page.setViewportSize({ width: 320, height: 780 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await page.setViewportSize({ width: 1280, height: 800 });

  const saveStage = page.getByRole('button', { name: 'Save stage draft' });
  await page.getByRole('link', { name: 'Create deposit draft' }).click();
  await page.getByLabel('Notes (optional)').fill('Fictional stage note');
  await page
    .getByRole('link', { name: 'Back to project', exact: true })
    .click();
  const leave = page.getByRole('dialog', { name: 'Leave this form?' });
  await leave.getByRole('button', { name: 'Stay' }).click();
  await expect(page.getByLabel('Notes (optional)')).toHaveValue(
    'Fictional stage note',
  );
  await saveStage.click();
  const stale = await openReview(page);
  const secondTab = await context.newPage();
  await secondTab.goto(projectUrl);
  await secondTab.getByRole('link', { name: 'Edit project' }).click();
  await secondTab.getByLabel('Agreed project total').fill('500.01');
  await secondTab.getByRole('button', { name: 'Save project' }).click();
  await expect(secondTab.getByRole('heading', { name: project })).toBeVisible();
  await expect(stale.getByText(/Invoice details changed/)).toBeVisible();
  await expect(
    stale.getByRole('button', { name: 'Issue invoice' }),
  ).toBeDisabled();
  await stale.getByRole('button', { name: 'Close' }).click();
  await secondTab.close();

  await issue(page, /^inv_\d+_001_example_mosaic_co/);
  await page.getByRole('link', { name: 'View project', exact: true }).click();
  await expect(gate).toBeVisible();
  await page
    .getByRole('link', { name: /^inv_\d+_001_example_mosaic_co/ })
    .first()
    .click();
  const depositPayment = await pay(page, 'EXAMPLE-DEP', true);
  await download(page, /^rct_\d+_001_example_mosaic_co\.pdf$/);
  await page.goto(projectUrl);
  await page.getByRole('link', { name: 'Create final balance draft' }).click();
  await saveStage.click();
  await issue(page, /^inv_\d+_002_example_mosaic_co/);
  const finalInvoice = page.url();
  const finalFilename = /^inv_\d+_002_example_mosaic_co\.pdf$/;
  const invoiceBytes = await download(page, finalFilename);
  await page.goto(depositPayment);
  await page.getByRole('button', { name: 'Reverse payment' }).click();
  const reversal = page.getByRole('dialog', { name: 'Reverse this payment?' });
  await reversal.getByLabel('Reason').fill('Fictional dependency check');
  await reversal.getByRole('button', { name: 'Confirm full reversal' }).click();
  await expect(reversal.getByRole('alert')).toContainText(/live stage invoice/);

  await page.goto(finalInvoice);
  const finalPayment = await pay(page, 'EXAMPLE-FINAL');
  const receiptFilename = /^rct_\d+_002_example_mosaic_co\.pdf$/;
  const receiptBytes = await download(page, receiptFilename);
  await page.goto(projectUrl);
  await expect(page.getByText(/Completed/)).toBeVisible();
  await page.goto(finalPayment);
  await page.getByRole('button', { name: 'Reverse payment' }).click();
  await reversal.getByLabel('Reason').fill('Fictional correction');
  await reversal.getByRole('button', { name: 'Confirm full reversal' }).click();
  await expect(page.getByText('Payment reversed in the ledger.')).toBeVisible();
  expect(await download(page, receiptFilename)).toEqual(receiptBytes);

  await page.goto(finalInvoice);
  await page.getByRole('button', { name: 'Cancel invoice' }).click();
  const cancellation = page.getByRole('dialog', {
    name: 'Cancel this invoice?',
  });
  await cancellation.getByLabel('Reason').fill('Fictional invoice replacement');
  await cancellation.getByRole('button', { name: 'Cancel invoice' }).click();
  await expect(cancellation).toBeHidden();
  expect(await download(page, finalFilename)).toEqual(invoiceBytes);
  await page.getByRole('link', { name: 'View project', exact: true }).click();
  await page.getByRole('link', { name: 'Create final balance draft' }).click();
  await saveStage.click();
  await issue(page, /^inv_\d+_003_example_mosaic_co/);
  await page.goto(projectUrl);
  await page
    .getByRole('link', { name: 'Payments and receipts', exact: true })
    .click();
  await expect(page.getByRole('cell', { name: /Reversed/ })).toHaveCount(1);
  await expect(
    page.getByRole('link', { name: client, exact: true }),
  ).toHaveCount(2);
});
