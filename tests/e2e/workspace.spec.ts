import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const screenshotRoot = 'output/implementation-06';
const studio = 'Juniper Example Studio';

async function screenshot(page: Page, name: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
  await page.screenshot({
    path: screenshotRoot + '/' + name + '.png',
    fullPage: true,
    animations: 'disabled',
  });
}

async function setup(page: Page, capture = false) {
  await page.goto('./#/settings');
  await expect(
    page.getByRole('heading', { name: 'Set up your business' }),
  ).toBeVisible();
  if (capture) await screenshot(page, '01-setup');
  await page.getByLabel('Business name').fill(studio);
  await page.getByLabel('Time zone').fill('Africa/Johannesburg');
  await page.getByRole('button', { name: 'Create business' }).click();
  await expect(
    page.getByText('Business created.', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: /Business profile/ }),
  ).toBeVisible();
}

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

async function confirm(page: Page, action: string) {
  await page.getByRole('button', { name: action, exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: action, exact: true }).click();
}

async function logoPng(page: Page, colour: string) {
  const data = await page.evaluate((fill) => {
    const canvas = document.createElement('canvas');
    canvas.width = 144;
    canvas.height = 72;
    const draw = canvas.getContext('2d')!;
    draw.fillStyle = fill;
    draw.fillRect(0, 0, 144, 72);
    draw.fillStyle = '#fff';
    draw.font = 'bold 19px sans-serif';
    draw.textAlign = 'center';
    draw.fillText('JUNIPER', 72, 42);
    return canvas.toDataURL('image/png').split(',')[1]!;
  }, colour);
  return Buffer.from(data, 'base64');
}

test('sets up an empty ledger, edits settings, manages logo originals and raises annual floors', async ({
  page,
}) => {
  await page.goto('./#/customers');
  await expect(
    page.getByRole('link', { name: 'Go to business setup' }),
  ).toBeVisible();
  await setup(page, true);
  await screenshot(page, '09-settings');
  await page.getByRole('link', { name: /Business profile/ }).click();
  await page.getByLabel('Descriptor').fill('Independent design studio');
  await page.getByLabel('Email').fill('studio@example.test');
  await page.getByLabel('Phone').fill('+61 2 5550 0100');
  await page.getByLabel('Address').fill('11 Fictional Lane\nExample District');
  await page
    .getByLabel('Banking details')
    .fill(
      'Fictional Example Bank\nAccount holder: Juniper Example Studio\nReference: EXAMPLE ONLY',
    );
  await page.getByRole('button', { name: 'Save business profile' }).click();
  await expect(
    page.getByText('Business profile saved.', { exact: true }),
  ).toBeVisible();
  const logo = await logoPng(page, '#3e5a4e');
  await page.getByLabel('Logo file').setInputFiles({
    name: 'fictional.png',
    mimeType: 'image/png',
    buffer: logo,
  });
  await page.getByRole('button', { name: 'Upload logo' }).click();
  const image = page.getByRole('img', { name: 'Current business logo' });
  await expect(image).toBeVisible();
  await expect(image).toHaveJSProperty('naturalWidth', 144);
  await page.reload();
  await expect(page.getByLabel('Banking details')).toHaveValue(
    /Fictional Example Bank/,
  );
  await expect(image).toHaveJSProperty('naturalWidth', 144);
  await screenshot(page, '02-business-profile');
  const originalUrl = await image.getAttribute('src');

  await page.getByLabel('Logo file').setInputFiles({
    name: 'corrupt.png',
    mimeType: 'image/png',
    buffer: logo.subarray(0, 33),
  });
  await page.getByRole('button', { name: 'Replace logo' }).click();
  await expect(page.getByRole('alert')).toHaveText(/could not be decoded/);
  await expect(image).toHaveJSProperty('naturalWidth', 144);
  await page.getByLabel('Logo file').setInputFiles({
    name: 'wrong.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg/>'),
  });
  await page.getByRole('button', { name: 'Replace logo' }).click();
  await expect(page.getByRole('alert')).toHaveText(/supported image/);
  const replacement = await logoPng(page, '#252e42');
  await page.getByLabel('Logo file').setInputFiles({
    name: 'second.png',
    mimeType: 'image/png',
    buffer: replacement,
  });
  await page.getByRole('button', { name: 'Replace logo' }).click();
  await expect(
    page.getByText('Business logo saved.', { exact: true }),
  ).toBeVisible();
  await expect(image).toHaveJSProperty('naturalWidth', 144);
  await expect.poll(() => image.getAttribute('src')).not.toBe(originalUrl);
  const replacementUrl = await image.getAttribute('src');
  await confirm(page, 'Remove logo');
  await expect(page.getByText('No logo uploaded.')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Business logo' }),
  ).toBeFocused();
  for (const url of [originalUrl, replacementUrl]) {
    expect(url).toMatch(/^blob:/);
    await expect
      .poll(() =>
        page.evaluate(
          async (src) =>
            fetch(src!, { cache: 'no-store' }).then(
              () => false,
              () => true,
            ),
          url,
        ),
      )
      .toBe(true);
  }

  await page.goto('./#/settings/documents');
  await expect(page.getByLabel('Default currency')).toHaveValue('ZAR');
  await expect(page.getByLabel('Display locale')).toHaveValue('en-ZA');
  await expect(page.getByLabel('Payment term days')).toHaveValue('2');
  await page.getByLabel('Default currency').selectOption('KWD');
  await page.getByLabel('Display locale').fill('en-GB');
  await page.getByLabel('Payment term days').fill('14');
  await page.getByLabel('Default notes').fill('Thank you for your business.');
  await page.getByRole('button', { name: 'Save document preferences' }).click();
  await expect(
    page.getByText('Document preferences saved.', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Default currency')).toHaveValue('KWD');
  await expect(page.getByLabel('Payment term days')).toHaveValue('14');
  await screenshot(page, '03-document-preferences');

  await page.goto('./#/settings/numbering');
  await page.getByLabel('Civil year').fill('2026');
  await page.getByRole('button', { name: 'View year' }).click();
  await expect(page.getByText('inv_2026_001_sample_client')).toBeVisible();
  await expect(page.getByText('rct_2026_001_sample_client')).toBeVisible();
  await page.getByLabel('New invoice floor').fill('42');
  const raise = page.getByRole('button', {
    name: 'Raise invoice floor',
    exact: true,
  });
  await raise.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(raise).toBeFocused();
  await expect(page.getByText('inv_2026_001_sample_client')).toBeVisible();
  await confirm(page, 'Raise invoice floor');
  await expect(page.getByText('inv_2026_042_sample_client')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Invoices · 2026' }),
  ).toBeFocused();
  await expect(page.getByText('rct_2026_001_sample_client')).toBeVisible();
  await screenshot(page, '04-numbering');
  await page.getByLabel('Civil year').fill('2027');
  await page.getByRole('button', { name: 'View year' }).click();
  await expect(page.getByText('inv_2027_001_sample_client')).toBeVisible();
});

test('creates, searches, edits and archives customers and services through production routes', async ({
  page,
}) => {
  await setup(page);
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name: 'Customers' })
    .click();
  await page.getByRole('link', { name: 'Add customer' }).click();
  await page.getByRole('button', { name: 'Create customer' }).click();
  await expect(page.getByLabel('Customer name')).toBeFocused();
  await page.getByLabel('Customer name').fill('Cedar Example Co.');
  await page.getByLabel('Email').fill('cedar@example.test');
  await page.getByLabel('Phone').fill('+44 20 7946 0101');
  await page.getByLabel('Address').fill('45 Fictional Street\nMünchen');
  await page.getByRole('button', { name: 'Create customer' }).click();
  await expect(
    page.getByRole('heading', { name: 'Cedar Example Co.' }),
  ).toBeVisible();
  await expect(page).toHaveURL(/#\/customers\/[0-9a-f-]{36}$/);
  await page.reload();
  await expect(page.getByText('45 Fictional Street München')).toBeVisible();
  await page.getByRole('link', { name: 'Edit customer' }).click();
  await page.getByLabel('Phone').fill('+49 89 555 0100');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await expect(page.getByText('+49 89 555 0100')).toBeVisible();
  await screenshot(page, '06-customer-detail');
  await page.getByRole('main').getByRole('link', { name: 'Customers' }).click();
  const search = page.getByRole('searchbox', { name: 'Search customers' });
  await search.fill('cedAR');
  await expect(
    page.getByRole('link', { name: 'Cedar Example Co.', exact: true }),
  ).toBeVisible();
  await screenshot(page, '05-customers');
  await search.fill('missing');
  await expect(page.getByText('No names match this search.')).toBeVisible();
  await search.fill('cedar');
  await page
    .getByRole('link', { name: 'Cedar Example Co.', exact: true })
    .click();
  await confirm(page, 'Archive customer');
  await expect(
    page.getByText('Customer archived.', { exact: true }),
  ).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Customers' }).click();
  await expect(search).toHaveValue('cedar');
  await expect(page.getByText('No names match this search.')).toBeVisible();
  await page.getByLabel('Status').selectOption('archived');
  await expect(
    page.getByRole('link', { name: 'Cedar Example Co.', exact: true }),
  ).toBeVisible();

  await page.goto('./#/settings/services');
  await page.getByRole('link', { name: 'Add service' }).click();
  await page.getByLabel('Service name').fill('Illustration');
  await page.getByLabel('Description').fill('Fictional editorial illustration');
  await expect(page.getByLabel('Currency', { exact: true })).toHaveValue('ZAR');
  await page.getByLabel('Currency', { exact: true }).selectOption('JPY');
  await page.getByLabel('Unit price').fill('1e3');
  await page.getByRole('button', { name: 'Create service' }).click();
  await expect(page.getByRole('alert')).toHaveText(/nonnegative decimal/);
  await page.getByLabel('Unit price').fill('999999999999999999.123456');
  await page.getByRole('button', { name: 'Create service' }).click();
  await expect(page.getByText('JPY 999999999999999999.123456')).toBeVisible();
  await page.getByRole('link', { name: 'Edit service' }).click();
  await page.getByLabel('Unit price').fill('125.123456');
  await page.getByRole('button', { name: 'Save service' }).click();
  await expect(page.getByText('JPY 125.123456')).toBeVisible();
  await page.getByRole('link', { name: 'Services', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search services' }).fill('ILL');
  await expect(
    page.getByRole('link', { name: 'Illustration', exact: true }),
  ).toBeVisible();
  await screenshot(page, '07-services');

  const appearance = page.getByRole('banner').getByLabel('Appearance');
  await appearance.selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await screenshot(page, '08-mobile-dark');
  await page.setViewportSize({ width: 320, height: 680 });
  await noOverflow(page);
  await page.getByRole('link', { name: 'Illustration', exact: true }).click();
  await confirm(page, 'Archive service');
  await expect(
    page.getByText('Service archived.', { exact: true }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Services', exact: true }).click();
  await page.getByLabel('Status').selectOption('archived');
  await expect(
    page.getByRole('link', { name: 'Illustration', exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 800, height: 900 });
  await noOverflow(page);
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.addStyleTag({ content: 'html { zoom: 2; }' });
  await noOverflow(page);
});

test('shares committed changes across tabs and preserves an older dirty edit', async ({
  page,
  context,
}) => {
  await setup(page);
  await page.goto('./#/settings/business');
  await page.getByLabel('Descriptor').fill('Unsubmitted edit');
  const other = await context.newPage();
  await other.goto('./#/settings/business');
  await other.getByLabel('Descriptor').fill('Newer saved edit');
  await other.getByRole('button', { name: 'Save business profile' }).click();
  await expect(
    other.getByText('Business profile saved.', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      'A newer saved version is available. Your edits are still here.',
    ),
  ).toBeVisible();
  await expect(page.getByLabel('Descriptor')).toHaveValue('Unsubmitted edit');
  await expect(
    page.getByRole('button', { name: 'Save business profile' }),
  ).toBeDisabled();
  await confirm(page, 'Load latest version');
  await expect(page.getByLabel('Descriptor')).toHaveValue('Newer saved edit');
  await other.getByRole('banner').getByLabel('Appearance').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.getByLabel('Descriptor')).toHaveValue('Newer saved edit');
  await expect(page.getByRole('banner').getByLabel('Appearance')).toHaveValue(
    'dark',
  );
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter(
        (key) =>
          key !== 'invoice-generator.appearance' &&
          key !== 'invoice-generator.sidebar',
      ),
    ),
  ).toEqual([]);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  expect(page.url()).not.toContain(studio);
});
