import { expect, it } from 'vitest';
import { getCurrency } from './currency';
import {
  changePlanState,
  createRecurringSchedule,
  materialisedPeriodDefinition,
  recurringBatch,
  recurringPeriod,
} from './recurring';

it('keeps the frozen definition at paused starts and reports the last examined grid position', () => {
  const schedule = createRecurringSchedule(
    {
      businessId: 'business',
      customerId: 'customer',
      planId: 'plan',
      description: 'Editing',
      currency: getCurrency('ZAR'),
      cadence: 'monthly',
      start: '2026-01-31',
      end: '2026-02-28',
      due: { kind: 'end_of_period' },
    },
    '3.495',
  );
  const previouslyMaterialised = recurringPeriod(schedule, 1);
  const paused = changePlanState(schedule, 'paused', '2026-02-15');
  expect(recurringPeriod(paused, 1)).toBeNull();
  expect(materialisedPeriodDefinition(paused, 1)).toEqual(
    previouslyMaterialised,
  );
  expect(materialisedPeriodDefinition(paused, 2)).toBeNull();
  expect(recurringBatch(paused, '2026-05-01', 1)).toEqual({
    periods: [],
    nextIndex: null,
    cursor: 2,
  });
  expect(recurringBatch(paused, '2026-02-01', 2)).toEqual({
    periods: [],
    nextIndex: null,
    cursor: 2,
  });
});
