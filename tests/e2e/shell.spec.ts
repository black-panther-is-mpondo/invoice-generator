import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const sections = [
  ['Overview', '/'],
  ['Invoices', '/invoices'],
  ['Receipts', '/receipts'],
  ['Recurring', '/recurring'],
  ['Customers', '/customers'],
  ['Settings', '/settings'],
] as const;

function primaryNav(page: Page) {
  return page.getByRole('navigation', { name: 'Primary' });
}

function appearance(page: Page) {
  return page.getByRole('banner').getByRole('combobox', { name: 'Appearance' });
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

test('loads the production app and local assets at a static subpath', async ({
  page,
}) => {
  const errors: string[] = [];
  const origins = new Set<string>();

  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('request', (request) => origins.add(new URL(request.url()).origin));

  await page.setViewportSize({ width: 320, height: 640 });
  const response = await page.goto('./#/invoices');

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole('heading', { name: 'Invoices', level: 1 }),
  ).toBeVisible();
  expect([200, 304]).toContain((await page.reload())?.status());
  await expect(page).toHaveURL(/\/invoice-generator\/#\/invoices$/);
  await expect(
    page.getByRole('heading', { name: 'Invoices', level: 1 }),
  ).toBeVisible();
  await expect(page.locator('body')).toHaveCSS(
    'background-color',
    'rgb(247, 247, 248)',
  );
  expect(
    await page.evaluate(async () => {
      const font = await document.fonts.load('400 16px "Inter Variable"');
      return font.some((face) => face.status === 'loaded');
    }),
  ).toBe(true);
  await expectNoHorizontalOverflow(page);
  expect([...origins]).toEqual([new URL(page.url()).origin]);
  expect(errors).toEqual([]);
});

test('navigates to every section and follows browser history', async ({
  page,
}) => {
  await page.goto('./#/');
  await expect(primaryNav(page).getByRole('link')).toHaveText(
    sections.map(([name]) => name),
  );
  await expect(
    page.getByRole('heading', { level: 1, name: 'Overview' }),
  ).toBeVisible();

  for (const [name, path] of sections) {
    await primaryNav(page).getByRole('link', { name }).click();
    await expect(page).toHaveURL(`./#${path}`);
    await expect(primaryNav(page).getByRole('link', { name })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page).toHaveTitle(`${name} · Invoice Generator`);
  }
  await page.goBack();
  await expect(
    primaryNav(page).getByRole('link', { name: 'Customers' }),
  ).toHaveAttribute('aria-current', 'page');
  await page.goForward();
  await expect(
    primaryNav(page).getByRole('link', { name: 'Settings' }),
  ).toHaveAttribute('aria-current', 'page');
});

test('recovers from an unknown hash route after a browser refresh', async ({
  page,
  browserName,
}) => {
  await page.goto('./#/missing');
  const response = await page.reload();

  expect([200, 304]).toContain(response?.status());
  await expect(
    page.getByRole('heading', { name: 'Page not found', level: 1 }),
  ).toBeVisible();
  await expect(primaryNav(page).locator('a[aria-current="page"]')).toHaveCount(
    0,
  );
  const skip = page.getByRole('link', { name: 'Skip to content' });
  // Windows WebKit skips links in its default tab order.
  if (browserName === 'webkit') await skip.focus();
  else await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await expect(page).toHaveURL(/#\/missing$/);
  const returnLink = page.getByRole('link', { name: 'Return to Overview' });
  if (browserName === 'webkit') await returnLink.focus();
  else await page.keyboard.press('Tab');
  await expect(returnLink).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/#\/$/);
  await expect(
    page.getByRole('heading', { name: 'Overview', level: 1 }),
  ).toBeVisible();
});

test('persists the desktop sidebar and shows keyboard and pointer tooltips', async ({
  page,
}) => {
  await page.goto('./#/receipts');
  await expect(
    page.getByRole('heading', { name: 'Receipts', level: 1 }),
  ).toBeVisible();
  const sidebar = page.locator('#desktop-sidebar');
  const collapse = page.getByRole('button', {
    name: 'Collapse sidebar',
    expanded: true,
  });
  await expect(sidebar).toHaveCSS('width', '232px');

  await collapse.focus();
  await page.keyboard.press('Enter');
  const expand = page.getByRole('button', {
    name: 'Expand sidebar',
    expanded: false,
  });
  await expect(expand).toBeFocused();
  await expect(sidebar).toHaveCSS('width', '64px');

  await page.reload();
  await expect(expand).toBeVisible();
  const receipts = primaryNav(page).getByRole('link', {
    name: 'Receipts',
  });
  await expect(receipts).toHaveAttribute('aria-current', 'page');
  await receipts.focus();
  await expect(page.getByRole('tooltip')).toHaveText('Receipts');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await primaryNav(page).getByRole('link', { name: 'Recurring' }).hover();
  await expect(page.getByRole('tooltip')).toHaveText('Recurring');

  await expand.click();
  await page.reload();
  await expect(collapse).toBeVisible();
  await expect(sidebar).toHaveCSS('width', '232px');
});

test('keeps the 320 px drawer operable with keyboard and isolated from the page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() =>
    localStorage.setItem('invoice-generator.sidebar', 'collapsed'),
  );
  await page.goto('./#/');
  const open = page.getByRole('button', { name: 'Open navigation' });
  const drawer = page.getByRole('dialog', { name: 'Invoice Generator' });
  await expect(open).toBeVisible();
  await expect(primaryNav(page)).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Collapse sidebar' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Expand sidebar' }),
  ).toHaveCount(0);
  await page.getByRole('link', { name: 'Go to business setup' }).waitFor();
  await page.getByRole('link', { name: 'Skip to content' }).focus();
  await page.keyboard.press('Tab');
  await expect(open).toBeFocused();
  await page.keyboard.press('Enter');

  const close = drawer.getByRole('button', { name: 'Close navigation' });
  const settings = drawer.getByRole('link', { name: 'Settings' });
  await expect(drawer.getByRole('link')).toHaveText(
    sections.map(([name]) => name),
  );
  await expect(drawer.getByRole('link', { name: 'Overview' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(close).toBeFocused();
  await expect(drawer).toHaveAttribute('aria-modal', 'true');
  await expect(page.getByRole('main')).toHaveCount(0);
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden');
  await expectNoHorizontalOverflow(page);
  await page.keyboard.press('Shift+Tab');
  await expect(settings).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(page.locator('body')).toHaveCSS('overflow', 'visible');

  await page.keyboard.press('Space');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(drawer).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Settings' }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await open.click();
  await expect(drawer.getByRole('link', { name: 'Settings' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.mouse.click(314, 200);
  await expect(drawer).toHaveCount(0);
  await expect(open).toBeFocused();
});

test('releases a tablet drawer and hands off focus when the desktop rail appears', async ({
  page,
}) => {
  await page.setViewportSize({ width: 760, height: 900 });
  await page.goto('./#/settings');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Collapse sidebar' }),
  ).toBeFocused();
  await expect(
    page.getByRole('button', { name: 'Open navigation' }),
  ).toHaveCount(0);
  await expect(
    primaryNav(page).getByRole('link', { name: 'Settings' }),
  ).toHaveAttribute('aria-current', 'page');
  await expectNoHorizontalOverflow(page);
});

test('persists explicit and System appearance and updates native colour scheme', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('./#/settings');
  const root = page.locator('html');
  await expect(appearance(page)).toHaveValue('system');
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await expect(page.locator('body')).toHaveCSS(
    'background-color',
    'rgb(17, 17, 19)',
  );

  await expect(appearance(page)).toBeEnabled();
  await appearance(page).focus();
  await page.keyboard.press('Home');
  await expect(appearance(page)).toHaveValue('light');
  await expect(root).toHaveCSS('color-scheme', 'light');
  await page.reload();
  await expect(appearance(page)).toHaveValue('light');
  await expect(root).toHaveCSS('color-scheme', 'light');

  const settingsSelect = page
    .getByRole('main')
    .getByRole('combobox', { name: 'Appearance' });
  await settingsSelect.selectOption('dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(appearance(page)).toHaveValue('dark');
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await page.reload();
  await expect(appearance(page)).toHaveValue('dark');
  await expect(root).toHaveCSS('color-scheme', 'dark');

  await settingsSelect.selectOption('system');
  await expect(root).toHaveCSS('color-scheme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await page.reload();
  await expect(appearance(page)).toHaveValue('system');
  await expect(root).toHaveCSS('color-scheme', 'dark');
});

test('applies stored appearance before the application module runs', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() =>
    localStorage.setItem('invoice-generator.appearance', 'dark'),
  );
  await page.route('**/assets/*.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' }),
  );
  await page.goto('./#/');
  await expect(page.getByRole('main')).toHaveCount(0);
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await expect(page.locator('body')).toHaveCSS(
    'background-color',
    'rgb(17, 17, 19)',
  );
});
