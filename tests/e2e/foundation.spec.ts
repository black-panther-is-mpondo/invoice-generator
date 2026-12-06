import { expect, test } from '@playwright/test';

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
  const response = await page.goto('./#/');

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole('heading', { name: 'Invoice Generator', level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('main')).toContainText(
    'Application foundation is running.',
  );
  await expect(page.getByRole('main')).toHaveCSS('display', 'grid');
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
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  expect([...origins]).toEqual([new URL(page.url()).origin]);
  expect(errors).toEqual([]);
});

test('recovers from an unknown hash route after a browser refresh', async ({
  page,
}) => {
  await page.goto('./#/missing');
  const response = await page.reload();

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole('heading', { name: 'Page not found', level: 1 }),
  ).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('link', { name: 'Return to Invoice Generator' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/#\/$/);
  await expect(
    page.getByRole('heading', { name: 'Invoice Generator', level: 1 }),
  ).toBeVisible();
});
