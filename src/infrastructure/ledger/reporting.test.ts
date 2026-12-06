import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  Command,
  DraftInput,
  LedgerContext,
} from '../../application/ledger';
import { getCurrency, readFrozenCurrency } from '../../domain/currency';
import { reportTotals } from '../../domain/reporting';
import { exactNumber } from '../../application/invoice-editor';
import { connectLedger } from './index';
import { connectProjects } from './project-workspace';
import { connectRecurring } from './recurring-workspace';
import { connectReporting } from './reporting';
import { workspaceOperations } from './workspace';

describe('date-aware financial reporting', () => {
  let ops: ReturnType<typeof workspaceOperations>;
  let ledger: ReturnType<typeof connectLedger>;
  let recurring: ReturnType<typeof connectRecurring>;
  let reporting: ReturnType<typeof connectReporting>;
  let data: LedgerContext;
  let customerId: string;
  let now: Date;
  const scope = () => ({ businessId: data.business.id });
  const command = (): Command => ({
    ...scope(),
    generation: data.settings.generation,
    operationId: crypto.randomUUID(),
  });

  async function issue(id: string) {
    const review = await ledger.reviewInvoice(scope(), id);
    const reservation = await ledger.reserveInvoice({
      ...command(),
      ...review,
    });
    await ledger.finalise({
      ...command(),
      id: reservation.documentId!,
      expectedRevision: 0,
      payloadVersion: 1,
      blob: new Blob(['%PDF-1.7\nFictional reporting fixture'], {
        type: 'application/pdf',
      }),
    });
  }
  async function invoice(
    rate: string,
    patch: Partial<DraftInput> = {},
    issued = true,
  ) {
    const { id } = await ledger.saveDraft({
      ...command(),
      value: {
        customerId,
        currencyCode: 'ZAR',
        origin: { kind: 'standard' },
        lines: [
          { description: 'Fictional service', quantity: '1', unitRate: rate },
        ],
        discount: { kind: 'none' },
        issueDate: '2026-04-10',
        ...patch,
      },
    });
    if (issued) await issue(id);
    else
      await ledger.reserveInvoice({
        ...command(),
        ...(await ledger.reviewInvoice(scope(), id)),
      });
    return id;
  }
  async function payInvoice(id: string, date: string) {
    const row = await ledger.invoiceDetail(scope(), id);
    return ledger.confirmPayment({
      ...command(),
      confirmed: true,
      customerId,
      currencyCode: row.currency.code,
      frozenScale: row.currency.scale,
      amount: row.total,
      receivedDate: date,
      method: 'Transfer',
      allocation: {
        kind: 'allocated',
        targets: [
          {
            kind: 'invoice',
            invoiceId: id,
            expectedRevision: row.revision,
            amount: row.total,
          },
        ],
      },
    });
  }
  async function standalone(
    amount: string,
    currencyCode: string,
    receivedDate: string,
    payer = customerId,
  ) {
    return ledger.confirmPayment({
      ...command(),
      confirmed: true,
      customerId: payer,
      currencyCode,
      amount,
      receivedDate,
      method: 'Transfer',
      allocation: { kind: 'standalone', purpose: 'Fictional support' },
    });
  }
  async function reverse(paymentId: string, effectiveDate: string) {
    return ledger.reversePayment({
      ...command(),
      paymentId,
      today: '2026-05-20',
      effectiveDate,
      reason: 'Fictional correction',
    });
  }
  const report = (from: string, through: string, currencyCode = 'ZAR') =>
    reporting.report(scope(), { from, through, currencyCode });
  beforeEach(async () => {
    now = new Date('2026-05-20T10:00:00Z');
    ops = workspaceOperations({
      name: 'reporting-fixture',
      indexedDB: new IDBFactory(),
      IDBKeyRange,
      clock: () => now,
    });
    ledger = connectLedger(ops);
    recurring = connectRecurring(ops);
    reporting = connectReporting(ops);
    await ledger.open();
    data = await ledger.bootstrap({
      profile: { name: 'Example Studio', timezone: 'Africa/Johannesburg' },
    });
    customerId = (
      await ledger.saveCustomer({
        ...command(),
        value: { name: 'Example Client' },
      })
    ).id;
  });

  it('keeps staged balances and period cancellation history across backdated corrections', async () => {
    const projects = connectProjects(ops);
    const project = await projects.createProject({
      ...command(),
      value: {
        customerId,
        description: 'Fictional commission',
        currencyCode: 'ZAR',
        agreedTotal: '400.01',
        depositPercent: '30',
      },
    });
    async function issueStage(stage: 'deposit' | 'final', issueDate: string) {
      const { revision } = await projects.projectDetail(scope(), project.id);
      const { id } = await projects.saveStageDraft({
        ...command(),
        projectId: project.id,
        stage,
        issueDate,
        expectedRevision: revision,
      });
      await issue(id);
      return id;
    }
    const deposit = await issueStage('deposit', '2026-04-10');
    await payInvoice(deposit, '2026-04-12');
    const final = await issueStage('final', '2026-04-20');
    const original = await payInvoice(final, '2026-05-05');
    await reverse(original.id, '2026-05-15');
    await payInvoice(final, '2026-05-10');

    const { id: plan } = await recurring.createPlan({
      ...command(),
      value: {
        customerId,
        description: 'Fictional maintenance',
        currencyCode: 'ZAR',
        start: '2026-05-01',
        cadence: 'monthly',
        due: { kind: 'fixed_day', day: 3 },
        initialCharge: '30',
      },
    });
    await recurring.reconcilePlan(scope(), plan, data.settings.generation);
    const { record } = await recurring.periodDetail(scope(), plan, 0);
    await ledger.cancelPeriod({
      ...command(),
      id: record!.id,
      expectedRevision: record!.expectedRevision,
      effectiveDate: '2026-05-18',
      reason: 'Fictional cancellation',
    });

    expect(
      (await report('2026-04-01', '2026-04-30')).currencies[0],
    ).toMatchObject({
      invoiced: '400.01',
      netPayments: '120.00',
      outstanding: '280.01',
      overdue: '280.01',
    });
    expect(
      (await report('2026-05-01', '2026-05-12')).currencies[0],
    ).toMatchObject({
      invoiced: '0.00',
      netPayments: '560.02',
      outstanding: '30.00',
      overdue: '30.00',
    });
    expect(
      (await report('2026-05-01', '2026-05-17')).currencies[0],
    ).toMatchObject({
      netPayments: '280.01',
      outstanding: '30.00',
      overdue: '30.00',
    });
    expect(
      (await report('2026-05-01', '2026-05-18')).currencies[0],
    ).toMatchObject({
      netPayments: '280.01',
      outstanding: '0.00',
      overdue: '0.00',
    });
  });

  it('uses independent cutoff dates for invoice face values and balances', async () => {
    const id = await invoice('90');
    await ledger.cancelInvoice({
      ...command(),
      id,
      expectedRevision: (await ledger.invoiceDetail(scope(), id)).revision,
      effectiveDate: '2026-05-20',
      reason: 'Fictional cancellation',
    });
    // A different business timezone can place today on the prior date.
    now = new Date('2026-05-19T20:00:00Z');
    const result = await report('2026-04-01', '2026-05-31');
    expect(result.balanceDate).toBe('2026-05-19');
    expect(result.currencies[0]).toMatchObject({
      invoiced: '0.00',
      outstanding: '90.00',
      overdue: '90.00',
    });
  });
  afterEach(() => ledger.close());

  it('reconstructs prior balances and cash independently of current pointers and includes a period only once', async () => {
    const cancelled = await invoice('120');
    const paid = await payInvoice(cancelled, '2026-05-05');
    await reverse(paid.id, '2026-05-15');
    await ledger.cancelInvoice({
      ...command(),
      id: cancelled,
      expectedRevision: (await ledger.invoiceDetail(scope(), cancelled))
        .revision,
      effectiveDate: '2026-05-18',
      reason: 'Fictional cancellation',
    });
    await invoice('200', { issueDate: '2026-04-20' });
    await invoice('300', { issueDate: '2026-05-02' }, false);
    const cash = await standalone('10.50', 'ZAR', '2026-05-07');
    await reverse(cash.id, '2026-05-19');
    const other = (
      await ledger.saveCustomer({
        ...command(),
        value: { name: 'Another Example' },
      })
    ).id;
    await standalone('12.50', 'USD', '2026-05-07', other);
    const plan = (
      await recurring.createPlan({
        ...command(),
        value: {
          customerId,
          description: 'Fictional maintenance',
          currencyCode: 'ZAR',
          start: '2026-04-01',
          cadence: 'monthly',
          due: { kind: 'fixed_day', day: 8 },
          initialCharge: '60',
        },
      })
    ).id;
    await recurring.reconcilePlan(scope(), plan, data.settings.generation);
    const planView = await recurring.planDetail(scope(), plan);
    const may = await recurring.periodDetail(scope(), plan, 1);
    const periodInvoice = (
      await recurring.savePeriodDraft({
        ...command(),
        planId: plan,
        index: 1,
        expectedRevision: planView.revision,
        period: may.record,
        issueDate: '2026-05-02',
      })
    ).id;
    await issue(periodInvoice);
    const allocation = await recurring.reviewPeriodPayment(
      scope(),
      plan,
      [0, 2],
    );
    await ledger.confirmPayment({
      ...command(),
      confirmed: true,
      customerId,
      currencyCode: 'ZAR',
      amount: allocation.amount,
      receivedDate: '2026-05-08',
      method: 'Transfer',
      allocation: { kind: 'allocated', targets: [...allocation.targets] },
    });
    const before = (await ledger.context())!.settings.ledgerRevision;
    const april = await report('2026-04-01', '2026-04-30');
    expect(april.currencies[0]).toMatchObject({
      invoiced: '320.00',
      netPayments: '0.00',
      outstanding: '380.00',
      overdue: '380.00',
    });
    const historic = await report('2026-05-01', '2026-05-10');
    expect(historic.currencies[0]).toMatchObject({
      invoiced: '60.00',
      netPayments: '250.50',
      outstanding: '260.00',
      overdue: '260.00',
    });
    const current = await reporting.report(scope(), {
      from: '2026-05-01',
      through: '2026-06-30',
    });
    expect(current.balanceDate).toBe('2026-05-20');
    expect(
      current.currencies.map(({ currency, ...metrics }) => ({
        code: currency.code,
        ...metrics,
      })),
    ).toEqual([
      {
        code: 'USD',
        invoiced: '0.00',
        netPayments: '12.50',
        outstanding: '0.00',
        overdue: '0.00',
      },
      {
        code: 'ZAR',
        invoiced: '60.00',
        netPayments: '120.00',
        outstanding: '260.00',
        overdue: '260.00',
      },
    ]);
    expect(current.overdue.count).toBe(2);
    expect(current.upcoming.items).toEqual([
      expect.objectContaining({
        start: '2026-06-01',
        state: 'prepaid',
        amount: '60.00',
      }),
    ]);
    const customer = await reporting.report(scope(), {
      from: '2026-05-01',
      through: '2026-06-30',
      customerId,
    });
    expect(customer.currencies).toHaveLength(1);
    expect(customer.currencies[0]?.currency.code).toBe('ZAR');
    expect(
      customer.activity.every((item) => item.customerName === 'Example Client'),
    ).toBe(true);
    expect((await ledger.context())!.settings.ledgerRevision).toBe(before);
  });

  it('projects unreconciled periods read-only and paginates future starts without truncating totals', async () => {
    const id = (
      await recurring.createPlan({
        ...command(),
        value: {
          customerId,
          description: 'Fictional weekly plan',
          currencyCode: 'ZAR',
          start: '2026-05-04',
          cadence: 'weekly',
          due: { kind: 'fixed_day', day: 1 },
          initialCharge: '1.01',
        },
      })
    ).id;
    const before = (await ledger.context())!.settings.ledgerRevision;
    const first = await report('2026-05-01', '2027-05-01');
    expect(first.projectedCurrentCount).toBe(3);
    expect(first.currencies[0]).toMatchObject({
      outstanding: '3.03',
      overdue: '3.03',
    });
    expect(first.upcoming.items).toHaveLength(25);
    expect(first.upcoming.next).toBeDefined();
    const next = await reporting.report(scope(), {
      from: first.from,
      through: first.through,
      currencyCode: 'ZAR',
      upcomingAfter: first.upcoming.next,
    });
    expect(next.upcoming.count).toBe(first.upcoming.count);
    expect(next.upcoming.items[0]?.key).not.toBe(
      first.upcoming.items.at(-1)?.key,
    );
    expect(next.currencies).toEqual(first.currencies);
    expect((await recurring.planDetail(scope(), id)).nextIndex).toBe(0);
    expect((await ledger.context())!.settings.ledgerRevision).toBe(before);
  });

  it('aggregates beyond posted bounds and preserves negative subunit signs', () => {
    const totals = reportTotals();
    const unit = getCurrency('ZAR');
    totals.add('invoiced', unit, '999999999999999999999999.99');
    totals.add('invoiced', unit, '999999999999999999999999.99');
    totals.add('netPayments', unit, '-0.01');
    totals.add(
      'netPayments',
      readFrozenCurrency({ code: 'ZAR', scale: 3 }),
      '-0.001',
    );
    expect(totals.result()[0]).toMatchObject({
      invoiced: '1999999999999999999999999.98',
      netPayments: '-0.01',
    });
    expect(totals.result()[1]).toMatchObject({
      currency: { code: 'ZAR', scale: 3 },
      netPayments: '-0.001',
    });
    expect(exactNumber('-0.01', 'en-US')).toBe('-0.01');
  });
});
