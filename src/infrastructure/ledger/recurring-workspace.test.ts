import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  Command,
  LedgerContext,
  PlanInput,
} from '../../application/ledger';
import { connectLedger } from './index';
import { connectRecurring } from './recurring-workspace';
import { connectPayments } from './payment-workspace';
import { workspaceOperations } from './workspace';

describe('recurring workspace', () => {
  let ops: ReturnType<typeof workspaceOperations>;
  let ledger: ReturnType<typeof connectLedger>;
  let recurring: ReturnType<typeof connectRecurring>;
  let payments: ReturnType<typeof connectPayments>;
  let context: LedgerContext;
  let customerId: string;
  let now: string;
  const scope = () => ({ businessId: context.business.id });
  const command = (): Command => ({
    ...scope(),
    generation: context.settings.generation,
    operationId: crypto.randomUUID(),
  });
  const create = async (patch: Partial<PlanInput> = {}) =>
    (
      await recurring.createPlan({
        ...command(),
        value: {
          customerId,
          description: 'Fictional hosting',
          currencyCode: 'ZAR',
          start: '2026-01-31',
          cadence: 'monthly',
          due: { kind: 'fixed_day', day: 31 },
          initialCharge: '60.00',
          ...patch,
        },
      })
    ).id;
  const detail = (id: string) => recurring.planDetail(scope(), id);
  const reconcile = (id: string) =>
    recurring.reconcilePlan(scope(), id, context.settings.generation);
  async function pay(id: string, indices: number[]) {
    const review = await recurring.reviewPeriodPayment(scope(), id, indices);
    return ledger.confirmPayment({
      ...command(),
      confirmed: true,
      customerId,
      currencyCode: review.currency.code,
      frozenScale: review.currency.scale,
      amount: review.amount,
      receivedDate: (await detail(id)).today,
      method: 'Bank transfer',
      allocation: { kind: 'allocated', targets: [...review.targets] },
    });
  }
  beforeEach(async () => {
    now = '2026-03-05T10:00:00Z';
    ops = workspaceOperations({
      name: 'recurring-fixture',
      indexedDB: new IDBFactory(),
      IDBKeyRange,
      clock: () => new Date(now),
    });
    ledger = connectLedger(ops);
    recurring = connectRecurring(ops);
    payments = connectPayments(ops);
    await ledger.open();
    context = await ledger.bootstrap({
      profile: { name: 'Example Studio', timezone: 'Africa/Johannesburg' },
    });
    customerId = (
      await ledger.saveCustomer({
        ...command(),
        value: { name: 'Example Client' },
      })
    ).id;
  });
  afterEach(() => ledger.close());

  it('reconciles missed month-end periods and projects future boundaries without writes', async () => {
    const id = await create();
    await recurring.reconcileAll(scope(), context.settings.generation);
    const before = (await ledger.context())!.settings.ledgerRevision;
    const page = await recurring.periodPage(scope(), id);
    expect(
      page.items
        .slice(0, 3)
        .map((p) => [p.start, p.dueDate, p.state, Boolean(p.record)]),
    ).toEqual([
      ['2026-01-31', '2026-01-31', 'overdue', true],
      ['2026-02-28', '2026-02-28', 'overdue', true],
      ['2026-03-31', '2026-03-31', 'upcoming', false],
    ]);
    await reconcile(id);
    expect((await ledger.context())!.settings.ledgerRevision).toBe(before);
    expect((await detail(id)).needsReconcile).toBe(false);
  });

  it('settles nonconsecutive periods exactly and preserves payment when optional invoice is cancelled', async () => {
    const id = await create();
    await reconcile(id);
    const payment = await pay(id, [0, 2]);
    const saved = await payments.paymentDetail(scope(), payment.id);
    expect(saved.payment.amount).toBe('120.00');
    expect(
      saved.payment.receiptInputs?.allocations.map((a) => a.period?.start),
    ).toEqual(['2026-01-31', '2026-03-31']);
    expect((await recurring.periodDetail(scope(), id, 1)).state).toBe(
      'overdue',
    );
    const period = await recurring.periodDetail(scope(), id, 2);
    const request = {
      ...command(),
      planId: id,
      index: 2,
      expectedRevision: (await detail(id)).revision,
      period: period.record,
      issueDate: '2026-03-05',
    };
    const draft = await recurring.savePeriodDraft(request);
    await expect(recurring.savePeriodDraft(request)).resolves.toMatchObject({
      id: draft.id,
    });
    const review = await ledger.reviewInvoice(scope(), draft.id);
    expect(review.review).toMatchObject({
      total: '60.00',
      applied: '60.00',
      stillDue: '0.00',
    });
    const reserved = await ledger.reserveInvoice({ ...command(), ...review });
    const doc = await ledger.document(scope(), reserved.documentId!);
    await ledger.finalise({
      ...command(),
      id: doc.id,
      expectedRevision: doc.revision,
      payloadVersion: 1,
      blob: new Blob(['%PDF-1.7\nFictional test'], { type: 'application/pdf' }),
    });
    await ledger.cancelInvoice({
      ...command(),
      id: draft.id,
      expectedRevision: (await ledger.invoiceDetail(scope(), draft.id))
        .revision,
      reason: 'Fictional correction',
      effectiveDate: '2026-03-05',
    });
    expect((await recurring.periodDetail(scope(), id, 2)).state).toBe('paid');
    expect(
      (await ledger.listInvoices(scope(), { planId: id })).items[0]?.state,
    ).toBe('cancelled');
    expect(
      (await payments.listPayments(scope(), { planId: id })).items,
    ).toHaveLength(1);
    await ledger.reversePayment({
      ...command(),
      paymentId: payment.id,
      today: '2026-03-05',
      effectiveDate: '2026-03-05',
      reason: 'Fictional reversal',
    });
    expect((await recurring.periodDetail(scope(), id, 2)).state).toBe(
      'upcoming',
    );
  });

  it('preserves prepaid future periods through pause and prevents retroactive repricing', async () => {
    const id = await create();
    await reconcile(id);
    await pay(id, [2]);
    const plan = await detail(id);
    await expect(
      recurring.changePlanPrice({
        ...command(),
        id,
        expectedRevision: plan.revision,
        today: plan.today,
        effectiveFrom: '2026-03-31',
        amount: '80',
      }),
    ).rejects.toMatchObject({ detail: 'frozen_period' });
    await recurring.changePlanPrice({
      ...command(),
      id,
      expectedRevision: plan.revision,
      today: plan.today,
      effectiveFrom: '2026-04-30',
      amount: '80',
    });
    const fresh = await detail(id);
    await recurring.changePlanState({
      ...command(),
      id,
      expectedRevision: fresh.revision,
      today: fresh.today,
      state: 'paused',
    });
    const page = await recurring.periodPage(scope(), id);
    expect(page.items.map((p) => p.index)).toEqual([0, 1, 2]);
    expect(page.items[2]?.state).toBe('paid');
    expect(page.nextIndex).toBeUndefined();
    now = '2026-04-10T10:00:00Z';
    await reconcile(id);
    const paused = await detail(id);
    await recurring.changePlanState({
      ...command(),
      id,
      expectedRevision: paused.revision,
      today: paused.today,
      state: 'active',
    });
    expect(await recurring.periodDetail(scope(), id, 3)).toMatchObject({
      start: '2026-04-30',
      amount: '80.00',
    });
  });

  it('rejects a reviewed payment after the plan revision or workspace generation changes', async () => {
    const id = await create();
    await reconcile(id);
    const review = await recurring.reviewPeriodPayment(scope(), id, [2]);
    const payment = {
      ...command(),
      confirmed: true as const,
      customerId,
      currencyCode: review.currency.code,
      frozenScale: review.currency.scale,
      amount: review.amount,
      receivedDate: '2026-03-05',
      method: 'Bank transfer',
      allocation: { kind: 'allocated' as const, targets: [...review.targets] },
    };
    await expect(
      ledger.confirmPayment({ ...payment, generation: crypto.randomUUID() }),
    ).rejects.toMatchObject({ code: 'stale_generation' });
    await recurring.changePlanPrice({
      ...command(),
      id,
      expectedRevision: review.planRevision,
      today: '2026-03-05',
      effectiveFrom: '2026-03-31',
      amount: '80.00',
    });
    await expect(ledger.confirmPayment(payment)).rejects.toMatchObject({
      code: 'stale_revision',
    });
    expect(await recurring.periodDetail(scope(), id, 2)).toMatchObject({
      amount: '80.00',
      state: 'upcoming',
    });
    expect(
      (await payments.listPayments(scope(), { planId: id })).items,
    ).toHaveLength(0);
  });
});
