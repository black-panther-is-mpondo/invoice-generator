import { describe, expect, it } from 'vitest';
import { getCurrency } from './currency';
import {
  addPriceVersion,
  changePlanState,
  createRecurringSchedule,
  readRecurringSchedule,
  recurringPage,
  recurringPeriod,
} from './recurring';
import type { Cadence, ScheduleRecord } from './recurring';

const terms = {
  planId: 'sample-plan',
  businessId: 'sample-business',
  customerId: 'sample-customer',
  description: 'Fictional maintenance',
  currency: getCurrency('ZAR'),
  cadence: 'monthly',
  start: '2024-01-31',
  due: { kind: 'end_of_period' },
} as const;

const monthly = createRecurringSchedule(terms, '7.125');

describe('original-anchor recurring schedules', () => {
  it.each([
    {
      cadence: 'weekly',
      start: '2026-03-07',
      index: 1,
      expected: ['2026-03-14', '2026-03-21', '2026-03-20'],
    },
    {
      cadence: 'monthly',
      start: '2023-01-31',
      index: 1,
      expected: ['2023-02-28', '2023-03-31', '2023-03-30'],
    },
    {
      cadence: 'monthly',
      start: '2024-01-31',
      index: 1,
      expected: ['2024-02-29', '2024-03-31', '2024-03-30'],
    },
    {
      cadence: 'quarterly',
      start: '2025-11-30',
      index: 1,
      expected: ['2026-02-28', '2026-05-30', '2026-05-29'],
    },
    {
      cadence: 'annual',
      start: '2024-02-29',
      index: 3,
      expected: ['2027-02-28', '2028-02-29', '2028-02-28'],
    },
    {
      cadence: 'annual',
      start: '2024-02-29',
      index: 4,
      expected: ['2028-02-29', '2029-02-28', '2029-02-27'],
    },
  ] satisfies {
    cadence: Cadence;
    start: string;
    index: number;
    expected: string[];
  }[])(
    '$cadence $start period $index',
    ({ cadence, start, index, expected }) => {
      const schedule = createRecurringSchedule(
        { ...terms, cadence, start },
        '7.125',
      );
      const period = recurringPeriod(schedule, index);
      expect(period).toMatchObject({
        planId: terms.planId,
        currency: terms.currency,
        description: terms.description,
        start: expected[0],
        endExclusive: expected[1],
        endInclusive: expected[2],
        dueDate: expected[2],
        amount: '7.13',
      });
    },
  );

  it.each([
    ['weekly', '2026-03-07', 0, 2, '2026-03-10'],
    ['weekly', '2026-03-08', 0, 7, '2026-03-08'],
    ['monthly', '2024-01-31', 0, 28, '2024-02-28'],
    ['monthly', '2024-01-31', 0, 30, '2024-02-28'],
    ['monthly', '2024-01-31', 0, 31, '2024-01-31'],
    ['monthly', '2024-02-29', 0, 31, '2024-02-29'],
    ['monthly', '2026-12-31', 0, 15, '2027-01-15'],
    ['quarterly', '2026-03-30', 0, 5, '2026-04-05'],
    ['annual', '2024-02-29', 1, 28, '2025-02-28'],
    ['monthly', '2026-01-15', 0, 10, '2026-02-10'],
    ['monthly', '2026-01-15', 0, 15, '2026-01-15'],
  ] as const)(
    'applies fixed %s day from %s at index %i',
    (cadence, start, index, day, expected) => {
      const schedule = createRecurringSchedule(
        { ...terms, cadence, start, due: { kind: 'fixed_day', day } },
        '10',
      );
      expect(recurringPeriod(schedule, index)?.dueDate).toBe(expected);
    },
  );

  it('includes a start on the end date and preserves the full duration and price', () => {
    const schedule = createRecurringSchedule(
      { ...terms, end: '2024-02-29' },
      '10',
    );
    expect(recurringPeriod(schedule, 1)).toMatchObject({
      endExclusive: '2024-03-31',
      amount: '10.00',
    });
    expect(recurringPeriod(schedule, 2)).toBeNull();
    expect(
      recurringPage(schedule, '2024-04-30').periods.map(({ start }) => start),
    ).toEqual(['2024-01-31', '2024-02-29']);
  });

  it('stops reconciliation at cutoff while allowing a specific future period', () => {
    expect(recurringPage(monthly, '2024-01-30')).toEqual({
      periods: [],
      nextIndex: null,
    });
    expect(
      recurringPage(monthly, '2024-03-30').periods.map(({ start }) => start),
    ).toEqual(['2024-01-31', '2024-02-29']);
    expect(recurringPeriod(monthly, 2)?.start).toBe('2024-03-31');
    expect(recurringPage(monthly, '2024-03-31', 3)).toEqual({
      periods: [],
      nextIndex: null,
    });
  });

  it('bounds work by grid positions and makes progress through a paused gap', () => {
    const old = createRecurringSchedule(
      { ...terms, start: '0001-01-01', cadence: 'weekly' },
      '1',
    );
    expect(recurringPage(old, '9999-12-31')).toMatchObject({ nextIndex: 100 });
    expect(recurringPage(old, '9999-12-31').periods).toHaveLength(100);
    const paused = changePlanState(monthly, 'paused', '2024-01-30');
    const resumed = changePlanState(paused, 'active', '2024-03-30');
    expect(recurringPage(resumed, '2024-04-30', 0, 2)).toEqual({
      periods: [],
      nextIndex: 2,
    });
    expect(
      recurringPage(resumed, '2024-04-30', 2, 2).periods.map(
        ({ start }) => start,
      ),
    ).toEqual(['2024-03-31', '2024-04-30']);
  });

  it('honours today under the prior state and tomorrow under the new state', () => {
    const paused = changePlanState(monthly, 'paused', '2024-01-31');
    const resumed = changePlanState(paused, 'active', '2024-02-29');
    const cancelled = changePlanState(resumed, 'cancelled', '2024-03-31');
    expect(
      recurringPage(cancelled, '2024-05-30').periods.map(({ start }) => start),
    ).toEqual(['2024-01-31', '2024-03-31']);
    expect(recurringPeriod(cancelled, 1)).toBeNull();
    expect(recurringPeriod(cancelled, 3)).toBeNull();
    expect(recurringPeriod(monthly, 3)?.start).toBe('2024-04-30');
    expect(
      readRecurringSchedule(JSON.parse(JSON.stringify(cancelled))),
    ).toEqual(cancelled);
    expect(() => changePlanState(cancelled, 'active', '2024-04-01')).toThrow(
      expect.objectContaining({ code: 'invalid_transition' }),
    );
  });

  it('handles a same-day pause and resume or cancellation before the anchor', () => {
    const paused = changePlanState(monthly, 'paused', '2024-01-01');
    expect(changePlanState(paused, 'active', '2024-01-01').lifecycle).toEqual(
      [],
    );
    const cancelled = changePlanState(paused, 'cancelled', '2024-01-01');
    expect(cancelled.lifecycle).toEqual([
      { effectiveFrom: '2024-01-02', state: 'cancelled' },
    ]);
    expect(recurringPeriod(cancelled, 0)).toBeNull();
    expect(() => changePlanState(paused, 'active', '2023-12-31')).toThrow(
      expect.objectContaining({ code: 'date_order' }),
    );
    expect(() => changePlanState(paused, 'paused', '2024-01-02')).toThrow(
      expect.objectContaining({ code: 'invalid_transition' }),
    );
  });

  it.each([
    [{ start: '9999-12-31' }, 'date_range'],
    [{ end: '2024-01-30' }, 'date_order'],
    [{ cadence: 'daily' }, 'invalid_schedule'],
    [
      { cadence: 'weekly', due: { kind: 'fixed_day', day: 8 } },
      'invalid_schedule',
    ],
    [{ due: { kind: 'fixed_day', day: 32 } }, 'invalid_schedule'],
    [{ due: { kind: 'fixed_day', day: 0 } }, 'invalid_schedule'],
    [{ due: { kind: 'random' } }, 'invalid_schedule'],
    [{ description: '' }, 'invalid_input'],
  ])('rejects invalid schedule terms %j', (patch, code) => {
    expect(() =>
      createRecurringSchedule({ ...terms, ...patch } as ScheduleRecord, '1'),
    ).toThrow(expect.objectContaining({ code }));
  });

  it.each(
    [
      [],
      null,
      [{ effectiveFrom: '2024-02-29', amount: '10' }],
      [
        { effectiveFrom: '2024-01-31', amount: '10' },
        { effectiveFrom: '2024-01-31', amount: '20' },
      ],
      [
        { effectiveFrom: '2024-01-31', amount: '10' },
        { effectiveFrom: '2024-02-28', amount: '20' },
      ],
      [{ effectiveFrom: '2024-01-31', amount: '10.123' }],
    ].map((prices) => ({ prices })),
  )('rejects corrupt stored price histories %j', ({ prices }) => {
    expect(() =>
      readRecurringSchedule({
        ...terms,
        prices,
        lifecycle: [],
      } as ScheduleRecord),
    ).toThrow();
  });

  it.each(
    [
      null,
      [{ effectiveFrom: '2024-03-01', state: 'active' }],
      [
        { effectiveFrom: '2024-03-01', state: 'paused' },
        { effectiveFrom: '2024-03-01', state: 'active' },
      ],
    ].map((lifecycle) => ({ lifecycle })),
  )('rejects corrupt stored lifecycle histories %j', ({ lifecycle }) => {
    expect(() =>
      readRecurringSchedule({ ...monthly, lifecycle } as ScheduleRecord),
    ).toThrow();
  });

  it('enforces page bounds, validates stored records before use, and terminates at the calendar cap', () => {
    expect(() => recurringPage(monthly, '2024-05-31', 0, 101)).toThrow(
      expect.objectContaining({ field: 'limit' }),
    );
    expect(() => recurringPage(monthly, '2024-05-31', -1)).toThrow(
      expect.objectContaining({ field: 'fromIndex' }),
    );
    expect(() => recurringPeriod(monthly, 1.5)).toThrow(
      expect.objectContaining({ field: 'index' }),
    );
    expect(() => recurringPeriod({ ...monthly }, 0)).toThrow(
      expect.objectContaining({ field: 'schedule' }),
    );
    const edge = createRecurringSchedule(
      { ...terms, start: '9999-11-30', cadence: 'monthly' },
      '10',
    );
    expect(recurringPage(edge, '9999-12-31')).toMatchObject({
      periods: [{ start: '9999-11-30', endExclusive: '9999-12-30' }],
      nextIndex: null,
    });
    expect(recurringPeriod(edge, 1)).toBeNull();
  });
});

describe('recurring price version guards', () => {
  it.each(['0', '-0.01', '0.004', '-0'])(
    'rejects %s both initially and as a future price',
    (amount) => {
      expect(() => createRecurringSchedule(terms, amount)).toThrow(
        expect.objectContaining({ code: 'amount_sign' }),
      );
      expect(() =>
        addPriceVersion(
          monthly,
          { effectiveFrom: '2024-02-29', amount },
          '2024-02-28',
          [],
        ),
      ).toThrow(expect.objectContaining({ code: 'amount_sign' }));
    },
  );

  it('accepts the half-up threshold at scales zero, two and three', () => {
    expect(
      recurringPeriod(createRecurringSchedule(terms, '0.005'), 0)?.amount,
    ).toBe('0.01');
    const yen = createRecurringSchedule(
      { ...terms, currency: getCurrency('JPY') },
      '0.5',
    );
    expect(recurringPeriod(yen, 0)?.amount).toBe('1');
    expect(() =>
      createRecurringSchedule(
        { ...terms, currency: getCurrency('JPY') },
        '0.499999',
      ),
    ).toThrow(expect.objectContaining({ code: 'amount_sign' }));
    const dinar = createRecurringSchedule(
      { ...terms, currency: getCurrency('KWD') },
      '0.0005',
    );
    expect(recurringPeriod(dinar, 0)?.amount).toBe('0.001');
  });

  it('inserts ordered future prices and preserves earlier and later frozen periods', () => {
    const april = addPriceVersion(
      monthly,
      { effectiveFrom: '2024-04-30', amount: '12' },
      '2024-01-31',
      [],
    );
    const feb = addPriceVersion(
      april,
      { effectiveFrom: '2024-02-29', amount: '0.005' },
      '2024-02-28',
      ['2024-01-31', '2024-04-30'],
    );
    expect(
      recurringPage(feb, '2024-04-30').periods.map(
        ({ amount, priceEffectiveFrom }) => [amount, priceEffectiveFrom],
      ),
    ).toEqual([
      ['7.13', '2024-01-31'],
      ['0.01', '2024-02-29'],
      ['0.01', '2024-02-29'],
      ['12.00', '2024-04-30'],
    ]);
    expect(recurringPeriod(monthly, 1)?.amount).toBe('7.13');
    expect(Object.isFrozen(feb.prices[1])).toBe(true);
  });

  it.each([
    ['2024-01-30', '2024-01-01', [], 'invalid_price_boundary'],
    ['2024-02-28', '2024-02-27', [], 'invalid_price_boundary'],
    ['2024-02-29', '2024-02-29', [], 'invalid_price_boundary'],
    ['2024-01-31', '2024-01-30', [], 'invalid_price_boundary'],
    ['2024-02-29', '2024-01-31', ['2024-02-29'], 'frozen_period'],
    ['2024-02-29', '2024-01-31', ['2024-03-31'], 'frozen_period'],
  ] as const)(
    'rejects ineligible price %s against today %s',
    (effectiveFrom, today, starts, code) => {
      expect(() =>
        addPriceVersion(
          monthly,
          { effectiveFrom, amount: '10' },
          today,
          starts,
        ),
      ).toThrow(expect.objectContaining({ code }));
    },
  );

  it('requires the materialised start list before accepting a price change', () => {
    expect(() =>
      addPriceVersion(
        monthly,
        { effectiveFrom: '2024-02-29', amount: '10' },
        '2024-01-31',
        null as never,
      ),
    ).toThrow(expect.objectContaining({ field: 'materialisedStarts' }));
  });

  it('rejects boundaries excluded by lifecycle or the inclusive arrangement end', () => {
    const paused = changePlanState(monthly, 'paused', '2024-01-31');
    const ended = createRecurringSchedule({ ...terms, end: '2024-02-01' }, '3');
    for (const schedule of [paused, ended]) {
      expect(() =>
        addPriceVersion(
          schedule,
          { effectiveFrom: '2024-02-29', amount: '10' },
          '2024-01-31',
          [],
        ),
      ).toThrow(expect.objectContaining({ code: 'invalid_price_boundary' }));
    }
  });
});
