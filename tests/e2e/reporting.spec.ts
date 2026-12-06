import { expect, test } from '@playwright/test';

test.use({ actionTimeout: 10_000 });

test('reports issued invoices, advance payments and archived customer history at 320px', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const customer = 'Example Orchard Co.';
  const other = 'Example Meadow Co.';
  const plan = 'Fictional monthly maintenance';
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await page.clock.setFixedTime(new Date('2026-03-05T22:30:00Z'));
  await page.goto('./#/settings');
  await page.getByLabel('Business name').fill('Example Garden Studio');
  await page.getByLabel('Time zone').fill('Africa/Johannesburg');
  await page.getByRole('button', { name: 'Create business' }).click();
  await expect(page.getByText('Business created.')).toBeVisible();

  async function addCustomer(name: string) {
    await nav.getByRole('link', { name: 'Customers', exact: true }).click();
    await page.getByRole('link', { name: 'Add customer' }).click();
    await page.getByLabel(/Customer name/).fill(name);
    await page.getByRole('button', { name: 'Create customer' }).click();
    await expect(page.getByRole('heading', { name })).toBeVisible();
    return page.url();
  }
  const customerUrl = await addCustomer(customer);
  await addCustomer(other);
  await nav.getByRole('link', { name: 'Recurring', exact: true }).click();
  await page.getByRole('link', { name: 'New billing plan' }).click();
  await page.getByRole('button', { name: 'Choose customer' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: customer })
    .click();
  await page.getByLabel('Billing description').fill(plan);
  await page.getByLabel('Charge per period').fill('60');
  await page.getByLabel('First period start').fill('2026-01-31');
  await page.getByRole('button', { name: 'Create billing plan' }).click();
  await expect(page.getByRole('heading', { name: plan })).toBeVisible();

  async function confirmPayment() {
    await page.getByRole('button', { name: 'Review payment' }).click();
    const review = page.getByRole('dialog', {
      name: 'Confirm received payment',
    });
    await review
      .getByRole('checkbox', { name: /payment was received/ })
      .check();
    await review.getByRole('button', { name: 'Confirm payment only' }).click();
    await expect(page.getByText('No receipt has been issued.')).toBeVisible();
  }
  const planUrl = page.url();
  await page
    .getByRole('checkbox', { name: 'Select period 2026-01-31' })
    .check();
  await page
    .getByRole('checkbox', { name: 'Select period 2026-03-31' })
    .check();
  await page.getByRole('button', { name: 'Record payment (2)' }).click();
  await page.getByLabel('Received date').fill('2026-03-01');
  await confirmPayment();
  const advanceUrl = page.url();

  await page.goto(planUrl);
  const february = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Billing periods' }) });
  await february
    .getByRole('link', { name: 'Create invoice draft' })
    .nth(1)
    .click();
  await page.getByRole('button', { name: 'Save period draft' }).click();
  await page.getByRole('button', { name: 'Review saved draft' }).click();
  const invoiceReview = page.getByRole('dialog', {
    name: 'Review saved draft',
  });
  await invoiceReview
    .getByRole('checkbox', { name: /approve issuing/ })
    .check();
  await invoiceReview.getByRole('button', { name: 'Issue invoice' }).click();
  await expect(
    page.getByRole('button', { name: 'Download original PDF' }),
  ).toBeVisible();

  await nav.getByRole('link', { name: 'Receipts', exact: true }).click();
  await page.getByRole('link', { name: 'Standalone payment' }).click();
  await page.getByRole('button', { name: other }).click();
  await page
    .getByRole('combobox', { name: 'Currency', exact: true })
    .selectOption('USD');
  await page.getByLabel('Amount received').fill('12.50');
  await page.getByLabel('Payment purpose').fill('Fictional support');
  await confirmPayment();

  const zar = page.getByRole('region', { name: 'ZAR totals' }).locator('dd');
  const usd = page.getByRole('region', { name: 'USD totals' }).locator('dd');
  const upcoming = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Upcoming recurring billing' }),
  });
  async function filter(from: string, through: string, currency: string) {
    await page.getByLabel('From', { exact: true }).fill(from);
    await page.getByLabel('Through', { exact: true }).fill(through);
    await page
      .getByRole('combobox', { name: 'Currency', exact: true })
      .selectOption(currency);
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await expect(
      page.getByText(`Invoiced and net payments: ${from} to ${through}.`, {
        exact: false,
      }),
    ).toBeVisible();
  }
  await nav.getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(zar).toHaveText([
    'ZAR 60,00',
    'ZAR 120,00',
    'ZAR 60,00',
    'ZAR 0,00',
  ]);
  await expect(usd).toHaveText([
    'USD 0,00',
    'USD 12,50',
    'USD 0,00',
    'USD 0,00',
  ]);
  await expect(upcoming.getByText(/Already paid/)).toBeVisible();
  await expect(upcoming.getByRole('link', { name: plan })).toHaveCount(2);
  await filter('2026-02-01', '2026-02-28', 'ZAR');
  await expect(zar).toHaveText([
    'ZAR 0,00',
    'ZAR 0,00',
    'ZAR 120,00',
    'ZAR 60,00',
  ]);
  await expect(usd).toHaveCount(0);
  await filter('2026-03-01', '2026-03-01', 'ZAR');
  await expect(zar).toHaveText([
    'ZAR 0,00',
    'ZAR 120,00',
    'ZAR 60,00',
    'ZAR 0,00',
  ]);
  await expect(page.getByText('No matching financial activity.')).toBeVisible();
  await filter('2026-03-06', '2026-03-06', 'ZAR');
  await expect(zar).toHaveText([
    'ZAR 60,00',
    'ZAR 0,00',
    'ZAR 60,00',
    'ZAR 0,00',
  ]);
  await expect(
    page.getByRole('link', { name: 'Payment confirmed' }),
  ).toHaveAttribute('href', new URL(advanceUrl).hash);

  await page.goto(customerUrl);
  await page.getByRole('button', { name: 'Archive customer' }).click();
  await page
    .getByRole('dialog', { name: 'Archive this customer?' })
    .getByRole('button', { name: 'Archive customer' })
    .click();
  await expect(page.getByText('Customer archived.')).toBeVisible();
  await page.getByRole('link', { name: 'Billing and balances' }).click();
  await expect(zar).toHaveText([
    'ZAR 60,00',
    'ZAR 120,00',
    'ZAR 60,00',
    'ZAR 0,00',
  ]);
  await expect(usd).toHaveCount(0);
  await expect(page.getByText(other)).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 780 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBe(320);

  for (const [name, heading, record, section] of [
    [
      'Invoices',
      'Customer invoices',
      /inv_2026_001_example_orchard_co/,
      'Invoices',
    ],
    [
      'Payments and receipts',
      'Customer payments and receipts',
      customer,
      'Receipts',
    ],
    ['Recurring plans', 'Customer recurring plans', plan, 'Recurring'],
  ] as const) {
    await page.getByRole('link', { name, exact: true }).click();
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await expect(page.getByText(record).first()).toBeVisible();
    await expect(page.getByText(other)).toHaveCount(0);
    await expect(page).toHaveTitle(`${section} · Invoice Generator`);
    await page.getByRole('link', { name: 'Back to customer billing' }).click();
  }
});
