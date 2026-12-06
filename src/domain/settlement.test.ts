import { describe, expect, it } from 'vitest';
import { getCurrency, readFrozenCurrency } from './currency';
import {
  assertPeriodCancellation,
  currentObligationBalance,
  recurringInvoiceCharge,
  reversePayment,
  validatePayment,
} from './settlement';
import type {
  ConfirmedPayment,
  InvoiceObligation,
  Obligation,
  PaymentRequest,
  PeriodObligation,
} from './settlement';
import { calculateStages } from './staged-project';
import type { StagedProject } from './staged-project';

const scope = {
  businessId: 'example-business',
  customerId: 'example-customer',
  currency: getCurrency('ZAR'),
} as const;
const today = '2026-04-01';
const ordinary: InvoiceObligation = Object.freeze({
  ...scope,
  kind: 'invoice',
  origin: 'standard',
  state: 'issued',
  id: 'invoice-a',
  amount: '25.00',
  dueDate: '2026-03-31',
});
const periodA: PeriodObligation = Object.freeze({
  ...scope,
  kind: 'period',
  planId: 'plan-a',
  state: 'open',
  id: 'period-a',
  amount: '10.00',
  start: '2026-02-01',
  dueDate: '2026-02-28',
});
const periodB: PeriodObligation = Object.freeze({
  ...periodA,
  id: 'period-b',
  amount: '20.00',
  start: '2026-05-01',
  dueDate: '2026-05-31',
  invoice: Object.freeze({ id: 'optional-invoice-b', state: 'issued' }),
});
const deposit: InvoiceObligation = {
  ...ordinary,
  origin: 'deposit',
  projectId: 'project-a',
  id: 'deposit-a',
  amount: '1750.00',
};

type Request = Extract<PaymentRequest, { kind: 'allocated' }>;
const selection = (target: Obligation, amount = target.amount) => ({
  targetKind: target.kind,
  targetId: target.id,
  target,
  amount,
});
const request = (
  amount: string,
  selections: Request['selections'],
): Request => ({
  ...scope,
  amount,
  selections,
  kind: 'allocated',
  confirmed: true,
  receivedDate: '2026-03-01',
});
const standalone: PaymentRequest = {
  ...scope,
  amount: '1',
  kind: 'standalone',
  purpose: ' Fictional independent service ',
  receivedDate: today,
  confirmed: true,
};
const pendingPeriod: PeriodObligation = {
  ...periodA,
  invoice: { id: 'optional-invoice-a', state: 'pending_pdf' },
};

describe('payment confirmation', () => {
  it.each(['standard', 'ad_hoc', 'deposit', 'final'] as const)(
    'accepts exactly one complete %s invoice',
    (origin) => {
      const target: InvoiceObligation = {
        ...ordinary,
        origin,
        projectId: 'project-a',
      };
      const input = Object.freeze(
        request('25.0000', Object.freeze([selection(target, '25')])),
      );
      expect(validatePayment(input, today)).toEqual({
        ...scope,
        kind: 'allocated',
        amount: '25.00',
        receivedDate: '2026-03-01',
        allocations: [
          { targetKind: 'invoice', targetId: 'invoice-a', amount: '25.00' },
        ],
      });
      expect(target.activeAllocationId).toBeUndefined();
    },
  );

  it('accepts nonconsecutive early and late periods as targets, even with an optional invoice', () => {
    const result = validatePayment(
      request('30', [selection(periodB), selection(periodA)]),
      today,
    );
    expect(result.allocations).toEqual([
      { targetKind: 'period', targetId: 'period-b', amount: '20.00' },
      { targetKind: 'period', targetId: 'period-a', amount: '10.00' },
    ]);
    expect(
      result.allocations.reduce(
        (sum, entry) => sum + BigInt(entry.amount.replace('.', '')),
        0n,
      ),
    ).toBe(3000n);
    expect(Object.isFrozen(result.allocations[0])).toBe(true);
    expect(() =>
      validatePayment(
        request('20', [
          { ...selection(periodB), targetId: periodB.invoice!.id },
        ]),
        today,
      ),
    ).toThrow(expect.objectContaining({ code: 'allocation_mismatch' }));
  });

  it('accepts exactly three minor units and trailing zeros on posted payment input', () => {
    const currency = getCurrency('KWD');
    const target = { ...ordinary, currency, amount: '1.234' };
    const result = validatePayment(
      { ...request('1.2340', [selection(target)]), currency },
      today,
    );
    expect(result.amount).toBe('1.234');
  });

  it.each([
    ['no allocations', request('25', []), 'allocation_mismatch'],
    [
      'malformed allocations',
      request('25', null as never),
      'allocation_mismatch',
    ],
    [
      'multiple invoice targets',
      request('50', [
        selection(ordinary),
        selection({ ...ordinary, id: 'invoice-b' }),
      ]),
      'allocation_mismatch',
    ],
    [
      'mixed invoices and periods',
      request('35', [selection(periodA), selection(ordinary)]),
      'allocation_mismatch',
    ],
    [
      'duplicate period',
      request('20', [selection(periodA), selection(periodA)]),
      'allocation_mismatch',
    ],
    [
      'mixed plans',
      request('30', [
        selection(periodA),
        selection({ ...periodB, planId: 'plan-b' }),
      ]),
      'allocation_mismatch',
    ],
    [
      'actual vs selected kind',
      request('25', [{ ...selection(ordinary), targetKind: 'period' }]),
      'allocation_mismatch',
    ],
    [
      'unknown target type',
      request('25', [
        selection({ ...ordinary, kind: 'recurring_invoice' } as never),
      ]),
      'ineligible_obligation',
    ],
    [
      'different business',
      request('25', [
        selection({ ...ordinary, businessId: 'external-business' }),
      ]),
      'allocation_mismatch',
    ],
    [
      'different customer',
      request('25', [
        selection({ ...ordinary, customerId: 'unrelated-customer' }),
      ]),
      'allocation_mismatch',
    ],
    [
      'different currency',
      request('25', [selection({ ...ordinary, currency: getCurrency('JPY') })]),
      'currency_mismatch',
    ],
    [
      'different frozen scale',
      request('25', [
        selection({
          ...ordinary,
          currency: readFrozenCurrency({ code: 'ZAR', scale: 0 }),
        }),
      ]),
      'currency_mismatch',
    ],
    [
      'partial allocation',
      request('24.99', [selection(ordinary, '24.99')]),
      'allocation_mismatch',
    ],
    [
      'overpayment',
      request('25.01', [selection(ordinary, '25.01')]),
      'allocation_mismatch',
    ],
    [
      'wrong sum',
      request('35', [selection(periodA), selection(periodB)]),
      'allocation_mismatch',
    ],
    [
      'excess payment precision',
      request('25.001', [selection(ordinary)]),
      'excess_precision',
    ],
    [
      'excess allocation precision',
      request('25', [selection(ordinary, '25.001')]),
      'excess_precision',
    ],
    [
      'negative allocation',
      request('25', [selection(ordinary, '-25')]),
      'amount_sign',
    ],
    [
      'zero allocation',
      request('25', [selection(ordinary, '0')]),
      'amount_sign',
    ],
    ['negative original', request('-25', [selection(ordinary)]), 'amount_sign'],
    [
      'zero original',
      request('0', [selection({ ...ordinary, amount: '0' })]),
      'amount_sign',
    ],
    [
      'positive payment on zero invoice',
      request('1', [selection({ ...ordinary, amount: '0' }, '1')]),
      'allocation_mismatch',
    ],
    [
      'settled invoice',
      request('25', [
        selection({ ...ordinary, activeAllocationId: 'allocation-a' }),
      ]),
      'settlement_conflict',
    ],
    [
      'settled period',
      request('10', [
        selection({ ...periodA, activeAllocationId: 'allocation-a' }),
      ]),
      'settlement_conflict',
    ],
    [
      'draft invoice',
      request('25', [selection({ ...ordinary, state: 'draft' })]),
      'ineligible_obligation',
    ],
    [
      'cancelled invoice',
      request('25', [selection({ ...ordinary, state: 'cancelled' })]),
      'ineligible_obligation',
    ],
    [
      'void invoice',
      request('25', [selection({ ...ordinary, state: 'void' })]),
      'ineligible_obligation',
    ],
    [
      'cancelled period',
      request('10', [selection({ ...periodA, state: 'cancelled' })]),
      'ineligible_obligation',
    ],
    [
      'pending ordinary invoice',
      request('25', [selection({ ...ordinary, state: 'pending_pdf' })]),
      'pending_invoice',
    ],
    [
      'pending optional invoice',
      request('10', [selection(pendingPeriod)]),
      'pending_invoice',
    ],
    [
      'future received date',
      { ...request('25', [selection(ordinary)]), receivedDate: '2026-04-02' },
      'date_order',
    ],
    [
      'unconfirmed',
      { ...request('25', [selection(ordinary)]), confirmed: false },
      'invalid_payment',
    ],
  ] as const)('rejects %s', (_name, input, code) => {
    expect(() => validatePayment(input as Request, today)).toThrow(
      expect.objectContaining({ code }),
    );
  });

  it('requires a standalone purpose and refuses allocations or unsupported kinds', () => {
    expect(validatePayment(standalone, today)).toEqual({
      ...scope,
      amount: '1.00',
      kind: 'standalone',
      purpose: 'Fictional independent service',
      receivedDate: today,
      allocations: [],
    });
    expect(() =>
      validatePayment({ ...standalone, purpose: '  ' }, today),
    ).toThrow(expect.objectContaining({ field: 'purpose' }));
    expect(() =>
      validatePayment(
        { ...standalone, selections: [selection(ordinary)] } as never,
        today,
      ),
    ).toThrow(expect.objectContaining({ code: 'allocation_mismatch' }));
    expect(() =>
      validatePayment({ ...standalone, kind: 'reversal' } as never, today),
    ).toThrow(expect.objectContaining({ code: 'invalid_payment' }));
  });
});

describe('full compensating reversal', () => {
  const reversal = {
    reason: 'Example correction',
    effectiveDate: today,
    businessToday: today,
  };
  const prior: ConfirmedPayment = Object.freeze({
    ...scope,
    kind: 'allocated',
    id: 'payment-a',
    state: 'confirmed',
    amount: '30.00',
    receivedDate: '2026-03-01',
    allocations: Object.freeze([
      Object.freeze({
        targetKind: 'period',
        targetId: 'period-a',
        amount: '10.00',
        id: 'allocation-a',
      }),
      Object.freeze({
        targetKind: 'period',
        targetId: 'period-b',
        amount: '20.00',
        id: 'allocation-b',
      }),
    ] as const),
  });
  const paidA = { ...periodA, activeAllocationId: 'allocation-a' };
  const paidB = { ...periodB, activeAllocationId: 'allocation-b' };
  const paidDeposit = { ...deposit, activeAllocationId: 'deposit-allocation' };
  const depositPayment: ConfirmedPayment = {
    ...prior,
    amount: '1750.00',
    allocations: [
      {
        targetKind: 'invoice',
        targetId: deposit.id,
        amount: '1750.00',
        id: 'deposit-allocation',
      },
    ],
  };
  const project: StagedProject = {
    ...scope,
    projectId: 'project-a',
    state: 'active',
    terms: calculateStages(scope.currency, '3500.00', '50'),
    depositInvoices: [
      {
        invoiceId: 'deposit-a',
        identifier: 'inv_2026_001_example',
        state: 'issued',
        settlement: { allocationId: 'deposit-allocation', amount: '1750.00' },
      },
    ],
    finalInvoices: [],
  };

  it.each(['pending_pdf', 'issued', 'void'] as const)(
    'creates immutable linked negations with a %s receipt',
    (state) => {
      const result = reversePayment(prior, [paidB, paidA], {
        ...reversal,
        receipt: { paymentId: prior.id, state },
      });
      expect(result).toEqual({
        ...scope,
        kind: 'reversal',
        reversesPaymentId: prior.id,
        effectiveDate: today,
        reason: 'Example correction',
        amount: '-30.00',
        allocations: [
          {
            targetKind: 'period',
            targetId: 'period-a',
            amount: '-10.00',
            reversedAllocationId: 'allocation-a',
          },
          {
            targetKind: 'period',
            targetId: 'period-b',
            amount: '-20.00',
            reversedAllocationId: 'allocation-b',
          },
        ],
        voidPendingReceipt: state === 'pending_pdf',
      });
      expect(BigInt(result.amount.replace('.', ''))).toBe(
        result.allocations.reduce(
          (sum, allocation) => sum + BigInt(allocation.amount.replace('.', '')),
          0n,
        ),
      );
      expect(prior.amount).toBe('30.00');
      expect(paidB.activeAllocationId).toBe('allocation-b');
    },
  );

  it('reverses standalone payments without allocations and checks the original purpose', () => {
    const original = {
      ...standalone,
      purpose: 'Example purpose',
      id: 'standalone-a',
      state: 'confirmed',
      allocations: [],
    } as const;
    expect(reversePayment(original, [], reversal)).toMatchObject({
      reversesPaymentId: 'standalone-a',
      amount: '-1.00',
      allocations: [],
      voidPendingReceipt: false,
    });
    expect(() =>
      reversePayment({ ...original, purpose: ' ' }, [], reversal),
    ).toThrow(expect.objectContaining({ field: 'purpose' }));
  });

  it.each(['2026-03-01', '2026-03-15', '2026-04-01'])(
    'accepts reversal effective %s within the inclusive business date window',
    (effectiveDate) => {
      expect(
        reversePayment(prior, [paidA, paidB], { ...reversal, effectiveDate }),
      ).toMatchObject({ effectiveDate, amount: '-30.00' });
    },
  );

  it.each(['2026-02-28', '2026-04-02'])(
    'rejects reversal effective %s outside the inclusive business date window',
    (effectiveDate) => {
      expect(() =>
        reversePayment(prior, [paidA, paidB], { ...reversal, effectiveDate }),
      ).toThrow(
        expect.objectContaining({ code: 'date_order', field: 'effectiveDate' }),
      );
    },
  );

  it('requires explicit business today at the runtime boundary', () => {
    const { effectiveDate, reason } = reversal;
    expect(() =>
      // @ts-expect-error Simulate an untyped caller omitting required business today.
      reversePayment(prior, [paidA, paidB], { effectiveDate, reason }),
    ).toThrow(
      expect.objectContaining({ code: 'invalid_date', field: 'businessToday' }),
    );
    expect(() =>
      reversePayment(prior, [paidA, paidB], {
        ...reversal,
        businessToday: '2026-04-31',
      }),
    ).toThrow(
      expect.objectContaining({ code: 'invalid_date', field: 'businessToday' }),
    );
  });

  it('checks the original, live targets, stored allocation links and receipt ownership', () => {
    const checks = [
      [
        () =>
          reversePayment(
            { ...prior, reversalId: 'already-reversed' },
            [paidA, paidB],
            reversal,
          ),
        'invalid_payment',
      ],
      [
        () =>
          reversePayment(
            { ...prior, state: 'reversed' } as never,
            [paidA, paidB],
            reversal,
          ),
        'invalid_payment',
      ],
      [
        () =>
          reversePayment(
            { ...prior, kind: 'standalone' } as never,
            [paidA, paidB],
            reversal,
          ),
        'invalid_payment',
      ],
      [() => reversePayment(prior, [paidA], reversal), 'allocation_mismatch'],
      [
        () => reversePayment(prior, [paidA, paidA], reversal),
        'allocation_mismatch',
      ],
      [
        () => reversePayment(prior, [paidA, periodB], reversal),
        'settlement_conflict',
      ],
      [
        () =>
          reversePayment(prior, [{ ...paidA, amount: '11' }, paidB], reversal),
        'allocation_mismatch',
      ],
      [
        () =>
          reversePayment(
            {
              ...prior,
              allocations: prior.allocations.map((item) => ({
                ...item,
                id: 'allocation-a',
              })),
            },
            [paidA, paidB],
            reversal,
          ),
        'allocation_mismatch',
      ],
      [
        () =>
          reversePayment(
            prior,
            [{ ...pendingPeriod, activeAllocationId: 'allocation-a' }, paidB],
            reversal,
          ),
        'pending_invoice',
      ],
      [
        () =>
          reversePayment(
            prior,
            [{ ...paidA, state: 'cancelled' }, paidB],
            reversal,
          ),
        'ineligible_obligation',
      ],
      [
        () =>
          reversePayment(prior, [paidA, paidB], {
            ...reversal,
            receipt: { state: 'pending_pdf', paymentId: 'unrelated' },
          }),
        'invalid_payment',
      ],
      [
        () =>
          reversePayment(prior, [paidA, paidB], { ...reversal, reason: ' ' }),
        'invalid_input',
      ],
      [
        () =>
          reversePayment(prior, [paidA, paidB], {
            ...reversal,
            effectiveDate: '2026-02-30',
          }),
        'invalid_date',
      ],
    ] as const;
    for (const [check, code] of checks)
      expect(check).toThrow(expect.objectContaining({ code }));
  });

  it('validates deposit dependencies during reversal', () => {
    const pendingFinal = {
      invoiceId: 'final-a',
      identifier: 'inv_2026_002_example',
      state: 'pending_pdf',
    } as const;
    expect(() =>
      reversePayment(depositPayment, [paidDeposit], reversal),
    ).toThrow(expect.objectContaining({ code: 'invalid_stage' }));
    expect(() =>
      reversePayment(depositPayment, [paidDeposit], {
        ...reversal,
        depositProject: null as never,
      }),
    ).toThrow(expect.objectContaining({ field: 'project' }));
    expect(() =>
      reversePayment(depositPayment, [paidDeposit], {
        ...reversal,
        depositProject: { ...project, terms: null as never },
      }),
    ).toThrow(expect.objectContaining({ field: 'project.terms' }));
    expect(() =>
      reversePayment(depositPayment, [paidDeposit], {
        ...reversal,
        depositProject: { ...project, businessId: 'other-business' },
      }),
    ).toThrow(expect.objectContaining({ code: 'invalid_stage' }));
    expect(() =>
      reversePayment(depositPayment, [paidDeposit], {
        ...reversal,
        depositProject: { ...project, customerId: 'other-customer' },
      }),
    ).toThrow(expect.objectContaining({ code: 'invalid_stage' }));
    expect(() =>
      reversePayment(depositPayment, [paidDeposit], {
        ...reversal,
        depositProject: { ...project, finalInvoices: [pendingFinal] },
      }),
    ).toThrow(expect.objectContaining({ code: 'stage_conflict' }));
    const result = reversePayment(depositPayment, [paidDeposit], {
      ...reversal,
      depositProject: {
        ...project,
        finalInvoices: [{ ...pendingFinal, state: 'void' }],
      },
    });
    expect(result.allocations).toEqual([
      {
        targetId: 'deposit-a',
        targetKind: 'invoice',
        amount: '-1750.00',
        reversedAllocationId: 'deposit-allocation',
      },
    ]);
  });
});

describe('recurring invoice and period preconditions', () => {
  const cancel = (period: PeriodObligation) =>
    assertPeriodCancellation(period, 'Example correction');
  it('shows the frozen full charge and zero still due when an already paid period is invoiced', () => {
    expect(
      recurringInvoiceCharge({
        ...periodA,
        activeAllocationId: 'allocation-a',
      }),
    ).toMatchObject({
      periodId: 'period-a',
      dueDate: '2026-02-28',
      applied: '10.00',
      stillDue: '0.00',
      calculation: { total: '10.00', discount: '0.00' },
    });
    expect(() => recurringInvoiceCharge(periodB)).toThrow(
      expect.objectContaining({ code: 'document_conflict' }),
    );
    expect(() => recurringInvoiceCharge(pendingPeriod)).toThrow(
      expect.objectContaining({ code: 'document_conflict' }),
    );
  });

  it.each(['void', 'cancelled'] as const)(
    'keeps the period payable and permits replacement after an invoice is %s',
    (state) => {
      const period: PeriodObligation = {
        ...periodA,
        invoice: { id: 'optional-invoice-a', state },
      };
      expect(recurringInvoiceCharge(period)).toMatchObject({
        applied: '0.00',
        stillDue: '10.00',
      });
      expect(
        validatePayment(request('10', [selection(period)]), today).amount,
      ).toBe('10.00');
      expect(() => cancel(period)).not.toThrow();
    },
  );

  it('blocks period cancellation while a numbered invoice or settlement is live', () => {
    expect(() => cancel(pendingPeriod)).toThrow(
      expect.objectContaining({ code: 'pending_invoice' }),
    );
    expect(() => cancel(periodB)).toThrow(
      expect.objectContaining({ code: 'document_conflict' }),
    );
    expect(() =>
      cancel({ ...periodA, activeAllocationId: 'allocation-a' }),
    ).toThrow(expect.objectContaining({ code: 'settlement_conflict' }));
    expect(() => cancel({ ...periodA, state: 'cancelled' })).toThrow(
      expect.objectContaining({ code: 'ineligible_obligation' }),
    );
    expect(() => cancel({ ...periodA, state: 'invalid' } as never)).toThrow(
      expect.objectContaining({ code: 'ineligible_obligation' }),
    );
    expect(() =>
      cancel({
        ...periodA,
        invoice: { id: 'draft-a', state: 'draft' },
      } as never),
    ).toThrow(expect.objectContaining({ code: 'invalid_transition' }));
    expect(() =>
      recurringInvoiceCharge({ ...periodA, state: 'cancelled' }),
    ).toThrow(expect.objectContaining({ code: 'ineligible_obligation' }));
    expect(() => cancel(periodA)).not.toThrow();
    expect(() => assertPeriodCancellation(periodA, ' ')).toThrow(
      expect.objectContaining({ field: 'reason' }),
    );
  });
});

describe('current obligation balance', () => {
  it.each([
    [ordinary, today, '25.00', '25.00'],
    [ordinary, ordinary.dueDate, '25.00', '0.00'],
    [{ ...ordinary, amount: '0' }, today, '0.00', '0.00'],
    [
      { ...ordinary, activeAllocationId: 'allocation-a' },
      today,
      '0.00',
      '0.00',
    ],
    [{ ...ordinary, state: 'cancelled' }, today, '0.00', '0.00'],
    [{ ...ordinary, state: 'pending_pdf' }, today, '0.00', '0.00'],
    [periodB, today, '0.00', '0.00'],
    [periodB, '2026-05-31', '20.00', '0.00'],
    [pendingPeriod, today, '10.00', '10.00'],
    [{ ...periodA, state: 'cancelled' }, today, '0.00', '0.00'],
  ] satisfies [Obligation, string, string, string][])(
    'projects %j at %s',
    (obligation, date, outstanding, overdue) => {
      expect(currentObligationBalance(obligation, date)).toEqual({
        currency: scope.currency,
        outstanding,
        overdue,
      });
    },
  );

  it('validates unknown obligation types, invoice origins and states', () => {
    expect(() =>
      currentObligationBalance(
        { ...ordinary, kind: 'optional_invoice' } as never,
        today,
      ),
    ).toThrow(expect.objectContaining({ code: 'ineligible_obligation' }));
    expect(() =>
      currentObligationBalance(
        { ...ordinary, origin: 'recurring' } as never,
        today,
      ),
    ).toThrow(expect.objectContaining({ field: 'invoice.origin' }));
    expect(() =>
      currentObligationBalance(
        { ...ordinary, state: 'invalid' } as never,
        today,
      ),
    ).toThrow(expect.objectContaining({ field: 'invoice.state' }));
  });
});
