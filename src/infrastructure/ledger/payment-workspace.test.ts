import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Command,
  ConfirmPayment,
  LedgerContext,
} from '../../application/ledger';
import { receiptIssuance } from '../../application/payment-workspace';
import { connectLedger } from './index';
import { connectPayments } from './payment-workspace';
import { workspaceOperations } from './workspace';

describe('payments and receipt orchestration', () => {
  let ops: ReturnType<typeof workspaceOperations>;
  let ledger: ReturnType<typeof connectLedger>;
  let payments: ReturnType<typeof connectPayments>;
  let data: LedgerContext;
  let customerId: string;
  const scope = () => ({ businessId: data.business.id });
  const command = (): Command => ({
    ...scope(),
    generation: data.settings.generation,
    operationId: crypto.randomUUID(),
  });
  const confirm = (): ConfirmPayment => ({
    ...command(),
    confirmed: true,
    customerId,
    currencyCode: 'ZAR',
    amount: '120.00',
    receivedDate: '2026-12-05',
    method: 'Bank transfer',
    allocation: { kind: 'standalone', purpose: 'Example work' },
  });
  const renderer = () => ({
    renderReceipt: vi.fn(async () => ({
      blob: new Blob(['%PDF-1.7\nFictional receipt test fixture'], {
        type: 'application/pdf',
      }),
      payloadVersion: 1 as const,
    })),
  });

  beforeEach(async () => {
    ops = workspaceOperations({
      name: 'payment-fixture',
      indexedDB: new IDBFactory(),
      IDBKeyRange,
      clock: () => new Date('2026-12-06T10:00:00Z'),
    });
    ledger = connectLedger(ops);
    payments = connectPayments(ops);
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
  afterEach(() => ledger.close());

  it('keeps payment committed through failed receipt rendering and recovers one original', async () => {
    const request = confirm();
    const { id } = await payments.confirmPayment(request);
    const render = renderer();
    render.renderReceipt.mockRejectedValueOnce(
      new Error('Test render failure'),
    );
    const service = receiptIssuance(payments, render);
    expect(
      (
        await service.issue(
          { ...command(), paymentId: id },
          crypto.randomUUID(),
        )
      ).state,
    ).toBe('pending_pdf');
    const pending = await payments.paymentDetail(scope(), id);
    const identifier = pending.receipt?.payload.identifier;
    expect(identifier).toBe('rct_2026_001_example_client');
    expect(await payments.confirmPayment(request)).toEqual({ id });
    const result = await receiptIssuance(payments, render).retryPending(
      command(),
      id,
    );
    expect(result.state).toBe('issued');
    const saved = await payments.paymentDetail(scope(), id);
    expect(saved.receipt?.payload.identifier).toBe(identifier);
    const original = await payments.original(
      scope(),
      saved.receipt!.document.id,
    );
    expect(await original.blob.text()).toContain(
      'Fictional receipt test fixture',
    );
    const reread = await service.issue(
      { ...command(), paymentId: id },
      crypto.randomUUID(),
    );
    expect(reread.state).toBe('issued');
    expect(render.renderReceipt).toHaveBeenCalledTimes(2);
    expect((await payments.listPayments(scope())).items).toHaveLength(1);
  });

  it('preserves issued originals on reversal and does not issue another receipt', async () => {
    const { id } = await payments.confirmPayment(confirm());
    const service = receiptIssuance(payments, renderer());
    await service.issue({ ...command(), paymentId: id }, crypto.randomUUID());
    const before = await payments.paymentDetail(scope(), id);
    await payments.reversePayment({
      ...command(),
      paymentId: id,
      today: '2026-12-06',
      effectiveDate: '2026-12-06',
      reason: 'Fictional entry correction',
    });
    const after = await payments.paymentDetail(scope(), id);
    expect(after.reversal?.amount).toBe('-120.00');
    expect(after.receipt?.document.sha256).toBe(
      before.receipt?.document.sha256,
    );
    expect((await payments.listPayments(scope())).items[0]?.reversed).toBe(
      true,
    );
    expect(
      (
        await service.issue(
          { ...command(), paymentId: id },
          crypto.randomUUID(),
        )
      ).state,
    ).toBe('issued');
  });

  it('rejects a late receipt finalisation after reversal and retains the void number', async () => {
    const { id } = await payments.confirmPayment(confirm());
    const reservation = await payments.reserveReceipt({
      ...command(),
      paymentId: id,
    });
    await payments.reversePayment({
      ...command(),
      paymentId: id,
      today: '2026-12-06',
      effectiveDate: '2026-12-06',
      reason: 'Fictional entry correction',
    });
    const render = renderer();
    expect(
      (await receiptIssuance(payments, render).retryPending(command(), id))
        .state,
    ).toBe('void');
    expect(render.renderReceipt).not.toHaveBeenCalled();
    const detail = await payments.paymentDetail(scope(), id);
    expect(detail.receipt?.document.id).toBe(reservation.documentId);
    expect(detail.receipt?.document.state).toBe('void');
  });

  it('reviews duplicate candidates and paginates across original payments', async () => {
    const first = await payments.confirmPayment(confirm());
    const second = confirm();
    await expect(payments.confirmPayment(second)).rejects.toMatchObject({
      code: 'duplicate_payment',
    });
    const candidates = await payments.duplicateCandidates(scope(), {
      customerId,
      currencyCode: 'ZAR',
      amount: '120',
      receivedDate: '2026-12-05',
    });
    expect(candidates.map((candidate) => candidate.id)).toEqual([first.id]);
    await payments.confirmPayment({
      ...second,
      reviewedCandidateIds: [first.id],
    });
    const page = await payments.listPayments(scope(), {
      prefix: 'example',
      limit: 1,
    });
    expect(page.items).toHaveLength(1);
    expect(page.next).toBeDefined();
    const next = await payments.listPayments(scope(), {
      prefix: 'example',
      limit: 1,
      after: page.next,
    });
    expect(next.items).toHaveLength(1);
    expect(next.items[0]?.id).not.toBe(page.items[0]?.id);
  });
});
