import { describe, expect, it } from 'vitest';
import { getCurrency } from './currency';
import {
  assertDepositReversible,
  calculateStages,
  stageInvoiceReservation,
} from './staged-project';
import type {
  NumberedStageInvoice,
  Stage,
  StagedProject,
} from './staged-project';

const zar = getCurrency('ZAR');
const usd = getCurrency('USD');
const depositInvoice: NumberedStageInvoice = Object.freeze({
  invoiceId: 'deposit-a',
  identifier: 'inv_2026_001_example',
  state: 'issued',
  settlement: Object.freeze({
    allocationId: 'paid-deposit-a',
    amount: '1750.00',
  }),
});
const project: StagedProject = Object.freeze({
  projectId: 'example-project',
  businessId: 'example-business',
  customerId: 'example-customer',
  state: 'active',
  terms: calculateStages(zar, '3500.00', '50'),
  depositInvoices: Object.freeze([depositInvoice]),
  finalInvoices: Object.freeze([]),
});

describe('stage arithmetic', () => {
  it.each([
    ['ZAR', '3500.00', '50', '1750.00', '1750.00'],
    ['ZAR', '1499.99', '25', '375.00', '1124.99'],
    ['ZAR', '1.01', '50', '0.51', '0.50'],
    ['JPY', '3', '50', '2', '1'],
    ['KWD', '1.233', '50', '0.617', '0.616'],
    ['CLF', '0.0003', '50', '0.0002', '0.0001'],
    [
      'ZAR',
      '999999999999999999999999.99',
      '0.000001',
      '10000000000000000.00',
      '999999989999999999999999.99',
    ],
  ])(
    'splits %s %s at %s percent without a rounding remainder',
    (code, total, percent, deposit, final) => {
      const terms = calculateStages(getCurrency(code), total, percent);
      expect(terms).toMatchObject({ agreedTotal: total, deposit, final });
      const toMinor = (value: string) => BigInt(value.replace('.', ''));
      expect(toMinor(terms.deposit) + toMinor(terms.final)).toBe(
        toMinor(total),
      );
    },
  );

  it.each([
    ['0', '50', 'amount_sign'],
    ['-2', '50', 'amount_sign'],
    ['2.001', '50', 'excess_precision'],
    ['2', '0', 'amount_sign'],
    ['2', '-1', 'amount_sign'],
    ['2', '100', 'invalid_stage'],
    ['2', '101', 'invalid_stage'],
    ['0.01', '50', 'invalid_stage'],
    ['0.02', '10', 'invalid_stage'],
  ])('rejects invalid split %s at %s percent', (total, percent, code) => {
    expect(() => calculateStages(zar, total, percent)).toThrow(
      expect.objectContaining({ code }),
    );
  });
});

describe('staged project gates', () => {
  const reserveFinal = (value: StagedProject) =>
    stageInvoiceReservation(value, 'final', 'final-a', 'inv_2026_002_example');

  it('uses the deposit association and the frozen final charge after full deposit settlement', () => {
    expect(reserveFinal(project)).toMatchObject({
      projectId: project.projectId,
      businessId: project.businessId,
      customerId: project.customerId,
      depositInvoiceId: 'deposit-a',
      terms: project.terms,
      calculation: { discount: '0.00', total: '1750.00' },
    });
    expect(project.finalInvoices).toEqual([]);
  });

  it.each([
    ['ZAR', '1.01', '0.51', '0.50'],
    ['JPY', '3', '2', '1'],
    ['KWD', '1.233', '0.617', '0.616'],
  ])(
    'requires the correct frozen half-up split in %s',
    (code, agreedTotal, deposit, final) => {
      const terms = Object.freeze({
        currency: getCurrency(code),
        agreedTotal,
        depositPercent: '50',
        deposit,
        final,
      });
      const withSettledDeposit = (
        frozenTerms: StagedProject['terms'],
      ): StagedProject => ({
        ...project,
        terms: frozenTerms,
        depositInvoices: [
          {
            ...depositInvoice,
            settlement: {
              allocationId: 'paid-deposit-a',
              amount: frozenTerms.deposit,
            },
          },
        ],
      });

      expect(reserveFinal(withSettledDeposit(terms))).toMatchObject({
        terms,
        calculation: { total: final },
      });

      const roundedDown = Object.freeze({
        ...terms,
        deposit: final,
        final: deposit,
      });
      const inconsistent = Object.freeze(withSettledDeposit(roundedDown));
      expect(() => reserveFinal(inconsistent)).toThrow(
        expect.objectContaining({
          code: 'invalid_stage',
          field: 'project.terms',
        }),
      );
      expect(inconsistent.terms).toEqual({
        ...terms,
        deposit: final,
        final: deposit,
      });
    },
  );

  it('calculates the first reservation from editable project terms and freezes its scope', () => {
    const draft: StagedProject = {
      ...project,
      state: 'draft',
      depositInvoices: [],
      terms: { ...project.terms, currency: usd, depositPercent: '60' },
    };
    const reservation = stageInvoiceReservation(
      draft,
      'deposit',
      'deposit-new',
      'inv_2026_002_example',
    );
    expect(reservation.terms).toMatchObject({
      currency: usd,
      deposit: '2100.00',
      final: '1400.00',
    });
    expect(reservation.calculation.total).toBe('2100.00');
    expect(Object.isFrozen(reservation.terms)).toBe(true);
  });

  it.each([
    { name: 'missing deposit', history: [] },
    {
      name: 'pending deposit',
      history: [
        { ...depositInvoice, state: 'pending_pdf', settlement: undefined },
      ],
    },
    {
      name: 'unpaid deposit',
      history: [{ ...depositInvoice, settlement: undefined }],
    },
    {
      name: 'partially paid deposit',
      history: [
        {
          ...depositInvoice,
          settlement: { allocationId: 'allocation', amount: '1749.99' },
        },
      ],
    },
  ] satisfies { name: string; history: NumberedStageInvoice[] }[])(
    'blocks final issuance with $name',
    ({ history }) => {
      expect(() =>
        reserveFinal({ ...project, depositInvoices: history }),
      ).toThrow(expect.objectContaining({ code: 'deposit_required' }));
    },
  );

  it.each(['pending_pdf', 'issued'] as const)(
    'prevents parallel numbered stages and deposit reversal with a %s final',
    (state) => {
      const existing: StagedProject = {
        ...project,
        finalInvoices: [
          { state, invoiceId: 'final-a', identifier: 'inv_2026_002_example' },
        ],
      };
      expect(() => reserveFinal(existing)).toThrow(
        expect.objectContaining({ code: 'stage_conflict' }),
      );
      expect(() =>
        assertDepositReversible(
          existing,
          project.projectId,
          depositInvoice.invoiceId,
          'paid-deposit-a',
        ),
      ).toThrow(expect.objectContaining({ code: 'stage_conflict' }));
    },
  );

  it.each(['cancelled', 'void'] as const)(
    'retains %s history and permits replacement under a new identity',
    (state) => {
      const history = Object.freeze([
        Object.freeze({ ...depositInvoice, state, settlement: undefined }),
      ]);
      const existing = { ...project, depositInvoices: history };
      expect(
        stageInvoiceReservation(
          existing,
          'deposit',
          'deposit-new',
          'inv_2026_003_example',
        ).calculation.total,
      ).toBe('1750.00');
      expect(() =>
        stageInvoiceReservation(
          existing,
          'deposit',
          'deposit-new',
          depositInvoice.identifier.toUpperCase(),
        ),
      ).toThrow(expect.objectContaining({ code: 'stage_conflict' }));
      expect(() =>
        stageInvoiceReservation(
          existing,
          'deposit',
          depositInvoice.invoiceId,
          'inv_2026_003_example',
        ),
      ).toThrow(expect.objectContaining({ code: 'stage_conflict' }));
      expect(history[0]?.state).toBe(state);
      expect(() =>
        stageInvoiceReservation(
          {
            ...existing,
            terms: { ...existing.terms, deposit: '1749.99', final: '1750.01' },
          },
          'deposit',
          'deposit-new',
          'inv_2026_003_example',
        ),
      ).toThrow(
        expect.objectContaining({
          code: 'invalid_stage',
          field: 'project.terms',
        }),
      );
      expect(() =>
        assertDepositReversible(
          {
            ...project,
            finalInvoices: [
              {
                state,
                invoiceId: 'final-old',
                identifier: 'inv_2026_002_example',
              },
            ],
          },
          project.projectId,
          depositInvoice.invoiceId,
          'paid-deposit-a',
        ),
      ).not.toThrow();
    },
  );

  it('checks current, identity, and frozen-state inconsistencies', () => {
    const checks = [
      [
        () =>
          assertDepositReversible(
            project,
            'another-project',
            depositInvoice.invoiceId,
            'paid-deposit-a',
          ),
        'settlement_conflict',
      ],
      [
        () =>
          assertDepositReversible(
            project,
            project.projectId,
            depositInvoice.invoiceId,
            'another-allocation',
          ),
        'settlement_conflict',
      ],
      [
        () =>
          reserveFinal({
            ...project,
            terms: { ...project.terms, final: '1800' },
          }),
        'invalid_stage',
      ],
      [
        () =>
          reserveFinal({
            ...project,
            terms: { ...project.terms, depositPercent: '100' },
          }),
        'invalid_stage',
      ],
      [
        () => reserveFinal({ ...project, state: 'cancelled' }),
        'ineligible_obligation',
      ],
      [
        () =>
          reserveFinal({
            ...project,
            depositInvoices: [{ ...depositInvoice, state: 'void' }],
          }),
        'invalid_stage',
      ],
      [
        () =>
          reserveFinal({
            ...project,
            depositInvoices: [depositInvoice, depositInvoice],
          }),
        'stage_conflict',
      ],
      [
        () =>
          reserveFinal({
            ...project,
            depositInvoices: [
              depositInvoice,
              {
                ...depositInvoice,
                invoiceId: 'new-deposit',
                identifier: 'new-identifier',
              },
            ],
          }),
        'stage_conflict',
      ],
      [
        () => reserveFinal({ ...project, depositInvoices: null as never }),
        'invalid_stage',
      ],
      [
        () =>
          stageInvoiceReservation(
            project,
            'middle' as Stage,
            'invoice',
            'unused-number',
          ),
        'invalid_stage',
      ],
    ] as const;
    for (const [check, code] of checks)
      expect(check).toThrow(expect.objectContaining({ code }));
  });
});
