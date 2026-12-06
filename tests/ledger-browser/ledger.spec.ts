import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import type {} from './harness/main';

test('upgrades real v1 profile records to the production directory indexes without dropping records', async ({
  page,
}) => {
  await open(page);
  const old = await page.evaluate(() => window.ledgerFixture.seedDirectory());
  const upgraded = await page.evaluate(() =>
    window.ledgerFixture.upgradeDirectory(),
  );
  expect(upgraded.context?.settings.ledgerRevision).toBe(4);
  expect(upgraded.customers.items).toMatchObject([
    { id: old.customer.id, name: 'Ｆictional Browser Customer' },
  ]);
  expect(upgraded.activeServices.items).toEqual([]);
  expect(upgraded.archivedServices.items).toMatchObject([
    { id: old.service.id, currencyCode: 'JPY', unitRate: '4.123456' },
  ]);
  await expect(
    page.evaluate(() => window.ledgerFixture.context()),
  ).rejects.toThrow('reload_required');
});

async function open(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.ledgerFixture));
}

test('finds a selective match after scanning a thousand invoices in the real V2 ledger', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await open(page);
  const observation = await page.evaluate(() =>
    window.ledgerFixture.listSample(),
  );
  expect(observation).toMatchObject({
    firstCount: 25,
    next: true,
    filteredCount: 1,
  });
  console.log(
    `Fictional 1,000-invoice query timings: first page ${Math.round(observation.firstMs)} ms, selective search ${Math.round(observation.filteredMs)} ms`,
  );
});

test('recovers a renderer failure through real IndexedDB, then reconciles concurrent finalisation and lost responses', async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  const pending = await page.evaluate(async () => {
    const o = window.ledgerFixture;
    const customer = await o.customer();
    const draft = await o.draft(customer.id);
    return o.issue(draft.id, 'render', 'Fictional failing renderer');
  });
  expect(pending).toMatchObject({
    state: 'pending_pdf',
    identifier: 'inv_2026_001_browser_fixture_client',
  });
  expect(pending.bytes).toBeUndefined();
  expect(
    await other.evaluate(
      (id) =>
        window.ledgerFixture.recover(id, 'quota', 'Fictional quota fixture'),
      pending.id,
    ),
  ).toMatchObject({ state: 'pending_pdf', identifier: pending.identifier });
  await page.reload();
  await page.waitForFunction(() => Boolean(window.ledgerFixture));
  const [first, second] = await Promise.all([
    page.evaluate(
      (id) =>
        window.ledgerFixture.recover(id, 'lost', 'Fictional first process'),
      pending.id,
    ),
    other.evaluate(
      (id) =>
        window.ledgerFixture.recover(id, 'normal', 'Fictional second process'),
      pending.id,
    ),
  ]);
  expect(first.state).toBe('issued');
  expect(first.bytes).toBe(second.bytes);
  expect(first.bytes).toMatch(/inv_2026_001_browser_fixture_client\n10.00/);
  expect(
    await other.evaluate(() => window.ledgerFixture.sequence()),
  ).toMatchObject({ next: 2 });
});

test('allocates numbers across tabs, rolls back a real abort and reopens original bytes after reload', async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  const customer = await page.evaluate(() => window.ledgerFixture.customer());
  const [first, second] = await Promise.all([
    page.evaluate((id) => window.ledgerFixture.draft(id), customer.id),
    other.evaluate((id) => window.ledgerFixture.draft(id), customer.id),
  ]);
  await expect(
    page.evaluate((id) => window.ledgerFixture.abortReservation(id), first.id),
  ).rejects.toThrow('transaction');
  const afterAbort = await other.evaluate(
    async (id) => ({
      sequence: await window.ledgerFixture.sequence(),
      invoice: await window.ledgerFixture.invoice(id),
    }),
    first.id,
  );
  expect(afterAbort.sequence).toBeUndefined();
  expect(afterAbort.invoice.invoice.state).toBe('draft');
  const reviewed = await page.evaluate(
    (id) => window.ledgerFixture.review(id),
    first.id,
  );
  const [a, b] = await Promise.all([
    page.evaluate((id) => window.ledgerFixture.reserve(id), first.id),
    other.evaluate((id) => window.ledgerFixture.reserve(id), second.id),
  ]);
  const metadata = await Promise.all(
    [a, b].map(({ documentId }) =>
      page.evaluate((id) => window.ledgerFixture.document(id), documentId!),
    ),
  );
  expect(metadata.map((row) => row.identifier).sort()).toEqual([
    'inv_2026_001_browser_fixture_client',
    'inv_2026_002_browser_fixture_client',
  ]);
  expect(
    await other.evaluate(() => window.ledgerFixture.sequence()),
  ).toMatchObject({ next: 3 });
  await expect(
    other.evaluate(
      (review) => window.ledgerFixture.reserve(review.id, review),
      reviewed,
    ),
  ).rejects.toThrow('stale_revision');
  await page.evaluate((id) => window.ledgerFixture.finish(id), a.documentId!);
  await page.reload();
  await page.waitForFunction(() => Boolean(window.ledgerFixture));
  const artifact = await page.evaluate(
    (id) => window.ledgerFixture.original(id),
    a.documentId!,
  );
  const expected = Buffer.from('%PDF-1.7\nA fictional Chromium fixture');
  expect(artifact.bytes).toEqual([...expected]);
  expect(artifact.metadata.sha256).toBe(
    createHash('sha256').update(expected).digest('hex'),
  );
});

test('requires fresh review after another tab changes default due terms', async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  const reviewed = await page.evaluate(async () => {
    const fixture = window.ledgerFixture;
    const customer = await fixture.customer();
    return fixture.review((await fixture.draft(customer.id)).id);
  });
  expect(reviewed.review.dueDate).toBe('2026-06-14');
  await other.evaluate(() => window.ledgerFixture.changeTerms(7));
  await expect(
    page.evaluate(
      (review) => window.ledgerFixture.reserve(review.id, review),
      reviewed,
    ),
  ).rejects.toThrow('stale_review');
  expect(
    await other.evaluate(() => window.ledgerFixture.sequence()),
  ).toBeUndefined();
  expect(
    (
      await other.evaluate(
        (id) => window.ledgerFixture.invoice(id),
        reviewed.id,
      )
    ).invoice.state,
  ).toBe('draft');
  const fresh = await page.evaluate(
    (id) => window.ledgerFixture.review(id),
    reviewed.id,
  );
  expect(fresh.review.dueDate).toBe('2026-06-19');
  await page.evaluate(
    (review) => window.ledgerFixture.reserve(review.id, review),
    fresh,
  );
  expect(
    (
      await other.evaluate(
        (id) => window.ledgerFixture.invoice(id),
        reviewed.id,
      )
    ).invoice.payload?.dueDate,
  ).toBe('2026-06-19');
});

test('serialises competing settlement and receipt reservation and rejects a late renderer after reversal', async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  const { customer, invoice } = await page.evaluate(async () => {
    const o = window.ledgerFixture;
    const customer = await o.customer();
    const draft = await o.draft(customer.id);
    const invoice = await o.reserve(draft.id);
    await o.finish(invoice.documentId!);
    return { customer, invoice };
  });
  const request = await page.evaluate(
    ({ customer, invoice }) =>
      window.ledgerFixture.paymentRequest(customer.id, invoice.id),
    { customer, invoice },
  );
  const distinct = {
    ...request,
    operationId: await other.evaluate(
      () => window.ledgerFixture.command().operationId,
    ),
  };
  const transfers = await Promise.allSettled([
    page.evaluate((request) => window.ledgerFixture.pay(request), request),
    other.evaluate((request) => window.ledgerFixture.pay(request), distinct),
  ]);
  expect(
    transfers.filter((result) => result.status === 'fulfilled'),
  ).toHaveLength(1);
  const actual = transfers.find((result) => result.status === 'fulfilled');
  if (!actual) throw new Error('Missing committed transfer');
  const paid = actual.value;
  expect(
    await other.evaluate((id) => window.ledgerFixture.payment(id), paid.id),
  ).toMatchObject({ allocations: [{ amount: '10.00' }] });
  const [a, b] = await Promise.all([
    page.evaluate((id) => window.ledgerFixture.receipt(id), paid.id),
    other.evaluate((id) => window.ledgerFixture.receipt(id), paid.id),
  ]);
  expect(a).toEqual(b);
  await other.evaluate((id) => window.ledgerFixture.reverse(id), paid.id);
  await expect(
    page.evaluate((id) => window.ledgerFixture.finish(id), a.documentId!),
  ).rejects.toThrow('stale_revision');
  expect(
    await page.evaluate(
      (id) => window.ledgerFixture.document(id),
      a.documentId!,
    ),
  ).toMatchObject({ state: 'void' });
});

test('reports a blocked upgrade, closes stale adapter tabs and upgrades without losing v1 data', async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  const original = await other.evaluate(() => window.ledgerFixture.context());
  await page.evaluate(() => window.ledgerFixture.holdOldConnection());
  await expect(
    other.evaluate(() => window.ledgerFixture.upgrade()),
  ).rejects.toThrow('blocked');
  await expect(
    page.evaluate(() => window.ledgerFixture.context()),
  ).rejects.toThrow('reload_required');
  await page.evaluate(() => window.ledgerFixture.releaseOldConnection());
  expect(await other.evaluate(() => window.ledgerFixture.probeV1())).toEqual(
    original,
  );
  expect(await other.evaluate(() => window.ledgerFixture.upgrade())).toEqual({
    fixtures: 1,
    businesses: 1,
  });
  await expect(
    page.evaluate(() => window.ledgerFixture.probeV1()),
  ).rejects.toThrow('reload_required');
  expect(original?.settings.ledgerRevision).toBe(1);
});
