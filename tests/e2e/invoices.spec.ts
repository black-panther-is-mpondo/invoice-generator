import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const screenshots = 'output/implementation-07';
const client = 'Fable Archive Co.';
test.use({ actionTimeout: 7_000 });

async function capture(page: Page, name: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
  await page.screenshot({
    path: `${screenshots}/${name}.png`,
    fullPage: true,
    animations: 'disabled',
  });
}

async function setup(page: Page) {
  await page.goto('./#/settings');
  await page.getByLabel('Business name').fill('Alder & Ink Studio');
  await page.getByLabel('Time zone').fill('Africa/Johannesburg');
  await page.getByRole('button', { name: 'Create business' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Business created.' }),
  ).toBeVisible();
  const drawer = page.getByRole('button', { name: 'Open navigation' });
  if (await drawer.isVisible()) await drawer.click();
  await page.getByRole('link', { name: 'Invoices', exact: true }).click();
  await expect(
    page.getByText('No invoices yet.', { exact: false }),
  ).toBeVisible();
}

async function newDraft(page: Page) {
  await page.getByRole('link', { name: 'New invoice' }).click();
  await page.getByRole('button', { name: 'Choose customer' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Create customer' }).click();
  await dialog.getByLabel(/Customer name/).fill(client);
  await dialog.getByLabel(/Email/).fill('accounts@example.test');
  await dialog
    .getByLabel(/Address/)
    .fill('15 Example Lane\nFictional District');
  await dialog.getByRole('button', { name: 'Save customer' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#invoice-editor').getByText(client)).toBeVisible();
}

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(
    await page.evaluate(() => document.documentElement.clientWidth),
  );
}

test('creates, reviews, reopens, duplicates and filters invoice drafts at the production subpath', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  const origins = new Set<string>();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => origins.add(new URL(request.url()).origin));
  await page.setViewportSize({ width: 1366, height: 900 });
  await setup(page);
  await capture(page, '01-empty-list');
  await newDraft(page);
  const editor = page.locator('#invoice-editor');
  await page.getByLabel('Issue date', { exact: true }).fill('2026-06-11');
  await page.getByLabel('Payment terms').selectOption('days');
  await page.getByLabel('Calendar days', { exact: true }).fill('14');
  await editor
    .getByRole('button', { name: 'Choose service for line 1' })
    .click();
  const picker = page.getByRole('dialog');
  await picker.getByRole('button', { name: 'Create service' }).click();
  await picker.getByLabel('Service name').fill('Editorial design');
  await picker.getByLabel('Description').fill('Editorial design and layout');
  await picker.getByLabel('Unit price').fill('1250.125');
  await picker.getByRole('button', { name: 'Save service' }).click();
  await expect(editor.getByLabel('Unit rate for line 1')).toHaveValue(
    '1250.125',
  );
  await editor.getByRole('button', { name: 'Add line' }).click();
  await expect(editor.getByLabel('Description for line 2')).toBeFocused();
  await editor
    .getByLabel('Description for line 2')
    .fill('Archive production support');
  await editor.getByLabel('Quantity for line 2').fill('2');
  await editor.getByLabel('Unit rate for line 2').fill('175.625');
  await editor.getByRole('button', { name: 'Move line 2 up' }).click();
  await expect(editor.getByLabel('Description for line 1')).toHaveValue(
    'Archive production support',
  );
  await expect(editor.getByLabel('Quantity for line 1')).toHaveValue('2');
  await expect(editor.getByLabel('Unit rate for line 2')).toHaveValue(
    '1250.125',
  );
  await editor
    .getByRole('combobox', { name: 'Discount', exact: true })
    .selectOption('percentage');
  await editor.getByLabel('Discount percentage').fill('5');
  await editor
    .getByLabel('Notes (optional)')
    .fill('Thank you for working with Alder & Ink.');
  const summary = page.getByRole('region', {
    name: 'Invoice document summary',
  });
  await expect(summary.getByText(/1.521,31/)).toBeVisible();
  await expect(summary.getByText('2026-06-25')).toBeVisible();
  await noOverflow(page);
  await capture(page, '03-desktop-editor');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole('button', { name: 'Edit', exact: true, pressed: true }),
  ).toBeVisible();
  await capture(page, '04-mobile-edit');
  const preview = page.getByRole('button', { name: 'Preview', exact: true });
  await preview.focus();
  await page.keyboard.press('Enter');
  await expect(preview).toBeFocused();
  await expect(summary.getByText('Archive production support')).toBeVisible();
  await noOverflow(page);
  await capture(page, '05-mobile-preview');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor.getByLabel('Discount percentage')).toHaveValue('5');
  await editor.getByRole('button', { name: 'Save draft' }).click();
  await expect(
    page.getByRole('heading', { name: 'Invoice details' }),
  ).toBeFocused();
  await expect(page.getByText('Draft saved.')).toBeVisible();
  const saved = page.url();
  await page.setViewportSize({ width: 1366, height: 900 });
  await capture(page, '06-draft-detail');
  await page.getByRole('button', { name: 'Review saved draft' }).click();
  const review = page.getByRole('dialog', { name: 'Review saved draft' });
  await expect(
    review.getByRole('button', { name: 'Issue invoice' }),
  ).toBeDisabled();
  await expect(review.getByText('14 calendar days (custom)')).toBeVisible();
  await expect(
    review.getByRole('link', { name: /Open draft PDF preview/ }),
  ).toBeVisible();
  await expect(
    review.getByText('Checking that the saved review is current…'),
  ).toHaveCount(0);
  await capture(page, '07-review-gate');
  await review.getByRole('button', { name: 'Close' }).click();
  await expect(
    page.getByRole('button', { name: 'Review saved draft' }),
  ).toBeFocused();
  await page.reload();
  await expect(page.getByText('Editorial design and layout')).toBeVisible();
  await page.getByRole('link', { name: 'Edit draft' }).click();
  await expect(editor.getByLabel('Discount percentage')).toHaveValue('5');
  await expect(editor.getByLabel('Calendar days', { exact: true })).toHaveValue(
    '14',
  );
  await expect(editor.getByLabel('Notes (optional)')).toHaveValue(
    'Thank you for working with Alder & Ink.',
  );
  await page
    .getByRole('link', { name: 'Back to invoice', exact: true })
    .click();
  await page.getByRole('button', { name: 'Duplicate as draft' }).click();
  await expect(
    page.getByText('New draft created from this invoice.'),
  ).toBeVisible();
  expect(page.url()).not.toBe(saved);
  await page.getByRole('link', { name: 'Back to invoices' }).click();
  await page.getByLabel('Search invoices').fill('fAbLe');
  await page
    .getByRole('combobox', { name: 'Status', exact: true })
    .selectOption('draft');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('link', { name: client })).toHaveCount(2);
  expect(page.url()).not.toContain('fAbLe');
  await capture(page, '02-populated-list-filters');
  await page.getByRole('link', { name: client }).first().click();
  await page.getByRole('link', { name: 'Back to invoices' }).click();
  await expect(page.getByLabel('Search invoices')).toHaveValue('fAbLe');
  await page.getByLabel('Appearance').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await capture(page, '08-dark-list');
  expect([...origins]).toEqual([new URL(page.url()).origin]);
  expect(errors).toEqual([]);
});

for (const interrupted of [false, true]) {
  test(`issues and downloads immutable PDF bytes (interrupted=${interrupted})`, async ({
    page,
  }, testInfo) => {
    await setup(page);
    if (interrupted) {
      await page.goto('./#/settings');
      await page.getByRole('link', { name: /Business profile/ }).click();
      const logo = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 60;
        canvas.height = 120;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#262626';
        context.fillRect(0, 0, 60, 120);
        return canvas.toDataURL().split(',')[1]!;
      });
      await page.getByLabel('Logo file').setInputFiles({
        name: 'fictional.png',
        mimeType: 'image/png',
        buffer: Buffer.from(logo, 'base64'),
      });
      await page.getByRole('button', { name: 'Upload logo' }).click();
      await expect(
        page.getByRole('img', { name: 'Current business logo' }),
      ).toBeVisible();
      await page.goto('./#/invoices');
    }
    await newDraft(page);
    const editor = page.locator('#invoice-editor');
    await editor
      .getByLabel('Description for line 1')
      .fill('Édition — archive support');
    await editor.getByLabel('Unit rate for line 1').fill('1250.125');
    if (!interrupted) {
      await page
        .getByRole('button', { name: 'Generate draft PDF preview' })
        .click();
      const link = page.getByRole('link', { name: /Open draft PDF preview/ });
      await expect(link).toBeVisible();
      const oldUrl = (await link.getAttribute('href'))!;
      await editor.getByLabel('Unit rate for line 1').fill('1250.126');
      await expect(link).toHaveCount(0);
      await expect
        .poll(() =>
          page.evaluate(
            async (url) =>
              await fetch(url).then(
                () => false,
                () => true,
              ),
            oldUrl,
          ),
        )
        .toBe(true);
    }
    await editor.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Draft saved.')).toBeVisible();

    if (!interrupted) {
      const fonts = '**/fonts/SourceSans3-Regular.ttf';
      await page.route(fonts, (route) => route.abort());
      await page.reload();
      await page.getByRole('button', { name: 'Review saved draft' }).click();
      const review = page.getByRole('dialog', { name: 'Review saved draft' });
      await expect(
        review.getByText(/Could not render the draft PDF/),
      ).toBeVisible();
      await expect(
        review.getByRole('button', { name: 'Issue invoice' }),
      ).toBeDisabled();
      await page.unroute(fonts);
      await review.getByRole('button', { name: 'Retry preview' }).click();
    } else {
      await page.getByRole('button', { name: 'Review saved draft' }).click();
    }
    const review = page.getByRole('dialog', { name: 'Review saved draft' });
    const preview = review.getByRole('link', {
      name: /Open draft PDF preview/,
    });
    await expect(preview).toBeVisible();
    expect(
      await page.evaluate(
        async (url) => {
          const response = await fetch(url);
          return (await response.blob()).slice(0, 5).text();
        },
        (await preview.getAttribute('href'))!,
      ),
    ).toBe('%PDF-');
    const issue = review.getByRole('button', {
      name: 'Issue invoice',
      exact: true,
    });
    await expect(issue).toBeDisabled();
    await review
      .getByRole('checkbox', { name: /reviewed this invoice/ })
      .check();

    if (interrupted) {
      await page.evaluate(() => {
        const add = IDBObjectStore.prototype.add;
        IDBObjectStore.prototype.add = function (
          ...args: Parameters<typeof add>
        ) {
          if (this.name === 'document_blobs') {
            IDBObjectStore.prototype.add = add;
            this.transaction.abort();
            throw new DOMException('Test: aborted PDF storage', 'AbortError');
          }
          return add.apply(this, args);
        };
      });
    }
    await issue.click();
    const identifier = page.getByText(/^inv_\d+_001_fable_archive_co$/);
    if (interrupted) {
      await expect(
        page.getByText('Pending PDF', { exact: true }),
      ).toBeVisible();
      await expect(identifier.first()).toBeVisible();
      await page.reload();
      await expect(
        page.getByRole('button', { name: 'Void reservation' }),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Retry PDF' }).click();
    }
    await expect(page.getByText('Invoice issued.')).toBeVisible();
    await expect(identifier.first()).toBeVisible();

    async function original(name: string) {
      const downloadEvent = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download original PDF' }).click();
      const download = await downloadEvent;
      expect(download.suggestedFilename()).toMatch(
        /^inv_\d+_001_fable_archive_co\.pdf$/,
      );
      const path = testInfo.outputPath(name);
      await download.saveAs(path);
      return readFile(path);
    }
    const before = await original('issued.pdf');
    expect(before.subarray(0, 5).toString()).toBe('%PDF-');
    await page.reload();
    expect(await original('reloaded.pdf')).toEqual(before);

    if (!interrupted) {
      await page.getByRole('link', { name: 'Record payment' }).click();
      await expect(page.getByLabel('Amount received')).toHaveCount(0);
      await page.getByRole('button', { name: 'Review payment' }).click();
      const payment = page.getByRole('dialog', {
        name: 'Confirm received payment',
      });
      const confirm = payment.getByRole('button', {
        name: 'Confirm payment only',
      });
      await expect(confirm).toBeDisabled();
      await payment
        .getByRole('checkbox', { name: /payment was received/ })
        .check();
      await confirm.click();
      await expect(page.getByText('No receipt has been issued.')).toBeVisible();
      const linkedInvoice = page.getByRole('link', { name: /^inv_/ });
      await linkedInvoice.click();
      await expect(
        page.getByRole('link', { name: 'View payments and receipts' }),
      ).toBeVisible();
      await expect(
        page.getByRole('link', { name: 'Record payment' }),
      ).toHaveCount(0);
      await page
        .getByRole('link', { name: 'View payments and receipts' })
        .click();
      await page.getByRole('link', { name: client }).click();
      await page.getByRole('button', { name: 'Reverse payment' }).click();
      const reversal = page.getByRole('dialog', {
        name: 'Reverse this payment?',
      });
      await reversal
        .getByLabel('Reason')
        .fill('Fictional transfer recorded in error');
      await reversal.getByLabel('Effective date').fill('2000-01-01');
      await reversal
        .getByRole('button', { name: 'Confirm full reversal' })
        .click();
      await expect(reversal.getByRole('alert')).toHaveText(
        /Choose a reversal date/,
      );
      await reversal
        .getByLabel('Effective date')
        .fill(
          (await reversal.getByLabel('Effective date').getAttribute('max'))!,
        );
      await reversal
        .getByRole('button', { name: 'Confirm full reversal' })
        .click();
      await expect(
        page.getByText('Payment reversed in the ledger.'),
      ).toBeVisible();
      await linkedInvoice.click();
      await expect(
        page.getByRole('link', { name: 'Record payment' }),
      ).toBeVisible();
    }
  });
}

test('protects editor navigation and keeps exact strings through currency, validation and mobile reflow', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 320, height: 720 });
  await setup(page);
  await newDraft(page);
  const editor = page.locator('#invoice-editor');
  await editor
    .getByLabel('Description for line 1')
    .fill('LongFictionalDescription'.repeat(25));
  await editor
    .getByLabel('Unit rate for line 1')
    .fill('900719925474099999.123456');
  await editor
    .getByRole('button', { name: 'Choose service for line 1' })
    .click();
  const pick = page.getByRole('dialog');
  await pick.getByRole('button', { name: 'Create service' }).click();
  await pick.getByLabel('Service name').fill('Fictional sample service');
  await pick.getByLabel('Description').fill('Photography review');
  await pick.getByLabel('Unit price').fill('2.345671');
  await pick.getByRole('button', { name: 'Save service' }).click();
  await expect(editor.getByLabel('Unit rate for line 1')).toHaveValue(
    '2.345671',
  );
  await editor
    .getByRole('combobox', { name: 'Currency', exact: true })
    .selectOption('KWD');
  await expect(
    editor.getByText(/This service uses another currency/),
  ).toBeVisible();
  await expect(editor.getByLabel('Unit rate for line 1')).toHaveValue(
    '2.345671',
  );
  await editor.getByRole('button', { name: 'Detach service' }).click();
  await expect(
    editor.getByText(/This service uses another currency/),
  ).toHaveCount(0);
  await editor
    .getByLabel('Description for line 1')
    .fill('LongFictionalDescription'.repeat(25));
  await editor
    .getByLabel('Unit rate for line 1')
    .fill('900719925474099999.123456');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Invoice document summary' }),
  ).toContainText('KWD');
  await noOverflow(page);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await editor.getByLabel('Quantity for line 1').fill('0');
  await editor.getByLabel('Description for line 1').focus();
  await expect(editor.getByText(/Enter a positive decimal/)).toBeVisible();
  await expect(editor.getByText(/Totals unavailable/)).toBeVisible();
  await noOverflow(page);
  await capture(page, '09-long-validation');
  await page.getByRole('link', { name: 'Back to invoices' }).click();
  const discard = page.getByRole('dialog', { name: 'Leave this invoice?' });
  await expect(discard.getByRole('button', { name: 'Stay' })).toBeFocused();
  await discard.getByRole('button', { name: 'Stay' }).click();
  await expect(editor.getByLabel('Quantity for line 1')).toHaveValue('0');
  await page.evaluate(() => history.back());
  await expect(discard).toBeVisible();
  await discard.getByRole('button', { name: 'Stay' }).click();
  await expect(page).toHaveURL(/#\/invoices\/new$/);
  const prompted = page.waitForEvent('dialog', { timeout: 5_000 });
  await page.evaluate(() => {
    window.setTimeout(() => location.reload(), 0);
  });
  const reload = await prompted;
  expect(reload.type()).toBe('beforeunload');
  await reload.dismiss();
  await expect(editor.getByLabel('Quantity for line 1')).toHaveValue('0');
  await page.setViewportSize({ width: 1024, height: 768 });
  await noOverflow(page);
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(discard).toBeVisible();
  await discard.getByRole('button', { name: 'Discard and leave' }).click();
  await expect(
    page.getByRole('heading', { name: 'Settings', level: 1 }),
  ).toBeVisible();
});

test('keeps dirty values after another tab edits the same invoice', async ({
  page,
  context,
}) => {
  await setup(page);
  await newDraft(page);
  await page
    .getByLabel('Description for line 1')
    .fill('Original fictional entry');
  await page.getByLabel('Unit rate for line 1').fill('148.123456');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved.')).toBeVisible();
  const url = page.url();
  const other = await context.newPage();
  await Promise.all([
    page.getByRole('link', { name: 'Edit draft' }).click(),
    other.goto(url + '/edit'),
  ]);
  await page.getByLabel('Description for line 1').fill('Dirty local value');
  await other.getByLabel('Description for line 1').fill('New committed value');
  await other.getByRole('button', { name: 'Save draft' }).click();
  await expect(other.getByText('Draft saved.')).toBeVisible();
  await expect(
    page.getByText(
      'A newer invoice or ledger version is available. Your edits are still here.',
    ),
  ).toBeVisible();
  await expect(page.getByLabel('Description for line 1')).toHaveValue(
    'Dirty local value',
  );
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  await page.getByRole('button', { name: 'Load latest version' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Load latest version' })
    .click();
  await expect(page.getByLabel('Description for line 1')).toHaveValue(
    'New committed value',
  );
});
