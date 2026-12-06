import {
  addDays,
  addMonths,
  civilDate,
  daysBetween,
  isoWeekday,
  lastDayOfMonth,
  MAX_CIVIL_DATE,
  MAX_CIVIL_DAY_OFFSET,
  monthsBetween,
} from './civil-date';
import type { CivilDate } from './civil-date';
import { readFrozenCurrency } from './currency';
import type { Currency } from './currency';
import { fail, requireInteger, requireRecord, requireText } from './errors';
import { editableDecimal, postedAmount, roundedAmount } from './money';

export type Cadence = 'weekly' | 'monthly' | 'quarterly' | 'annual';
export type PlanState = 'active' | 'paused' | 'cancelled';
export type DueRule = Readonly<
  { kind: 'end_of_period' } | { kind: 'fixed_day'; day: number }
>;

interface ScheduleTerms {
  readonly planId: string;
  readonly businessId: string;
  readonly customerId: string;
  readonly description: string;
  readonly currency: Currency;
  readonly start: string;
  readonly end?: string;
  readonly cadence: Cadence;
  readonly due: DueRule;
}

interface PriceVersion {
  readonly effectiveFrom: string;
  readonly amount: string;
}

interface LifecycleChange {
  readonly effectiveFrom: string;
  readonly state: PlanState;
}

export interface ScheduleRecord extends ScheduleTerms {
  readonly prices: readonly PriceVersion[];
  readonly lifecycle: readonly LifecycleChange[];
}

const validatedSchedule = Symbol('validated recurring schedule');
export type RecurringSchedule = ScheduleRecord & {
  readonly [validatedSchedule]: true;
};

function freezeSchedule(record: ScheduleRecord): RecurringSchedule {
  return Object.freeze(
    Object.defineProperty(record, validatedSchedule, { value: true }),
  ) as RecurringSchedule;
}

function requireValidatedSchedule(schedule: RecurringSchedule): void {
  requireRecord(schedule, 'schedule');
  if (schedule[validatedSchedule] !== true) {
    fail(
      'invalid_schedule',
      'schedule',
      'Read the stored schedule before making scheduling decisions.',
    );
  }
}

export interface ProjectedPeriod {
  readonly planId: string;
  readonly businessId: string;
  readonly customerId: string;
  readonly description: string;
  readonly currency: Currency;
  readonly cadence: Cadence;
  readonly index: number;
  readonly start: CivilDate;
  readonly endExclusive: CivilDate;
  readonly endInclusive: CivilDate;
  readonly dueDate: CivilDate;
  readonly amount: string;
  readonly priceEffectiveFrom: string;
}

export const MAX_PERIODS_PER_PAGE = 100;
export const MAX_RECURRING_PERIODS = Math.floor(MAX_CIVIL_DAY_OFFSET / 7);
const monthsPerPeriod = { monthly: 1, quarterly: 3, annual: 12 } as const;

export function requireCadence(cadence: unknown): Cadence {
  if (
    cadence !== 'weekly' &&
    cadence !== 'monthly' &&
    cadence !== 'quarterly' &&
    cadence !== 'annual'
  ) {
    fail(
      'invalid_schedule',
      'cadence',
      'Expected a supported billing cadence.',
    );
  }
  return cadence;
}

function boundary(terms: ScheduleTerms, index: number): CivilDate {
  return terms.cadence === 'weekly'
    ? addDays(terms.start, index * 7)
    : addMonths(terms.start, index * monthsPerPeriod[terms.cadence]);
}

function boundaryAtOrBefore(terms: ScheduleTerms, date: string): number {
  if (date < terms.start) return -1;
  if (terms.cadence === 'weekly')
    return Math.floor(daysBetween(terms.start, date) / 7);
  const index = Math.floor(
    monthsBetween(terms.start, date) / monthsPerPeriod[terms.cadence],
  );
  return boundary(terms, index) <= date ? index : index - 1;
}

function lastEligibleIndex(terms: ScheduleTerms): number {
  const lastComplete = boundaryAtOrBefore(terms, MAX_CIVIL_DATE) - 1;
  return terms.end === undefined
    ? lastComplete
    : Math.min(lastComplete, boundaryAtOrBefore(terms, terms.end));
}

function requireBoundary(
  terms: ScheduleTerms,
  date: CivilDate,
  lastIndex: number,
): void {
  const index = boundaryAtOrBefore(terms, date);
  if (index < 0 || index > lastIndex || boundary(terms, index) !== date) {
    fail(
      'invalid_price_boundary',
      'effectiveFrom',
      'Price must take effect on an eligible period boundary.',
    );
  }
}

function chargeAmount(amount: unknown, currency: Currency): string {
  const charge = editableDecimal(amount, 'positive', 'price.amount');
  return postedAmount(
    roundedAmount(charge, currency, 'price.amount'),
    currency,
    'positive',
    'price.amount',
  );
}

function readDueRule(due: DueRule, cadence: Cadence): DueRule {
  requireRecord(due, 'due');
  switch (due.kind) {
    case 'end_of_period':
      return Object.freeze({ kind: 'end_of_period' });
    case 'fixed_day':
      return Object.freeze({
        kind: 'fixed_day',
        day: requireInteger(
          due.day,
          1,
          cadence === 'weekly' ? 7 : 31,
          'invalid_schedule',
          'due.day',
        ),
      });
    default:
      fail(
        'invalid_schedule',
        'due.kind',
        'Expected end-of-period or fixed-day terms.',
      );
  }
}

function requirePlanTransition(from: PlanState, to: PlanState): void {
  if (!(
    (from === 'active' && (to === 'paused' || to === 'cancelled')) ||
    (from === 'paused' && (to === 'active' || to === 'cancelled'))
  )) {
    fail(
      'invalid_transition',
      'plan.state',
      'Expected a change between active and paused, or to cancelled.',
    );
  }
}

export function createRecurringSchedule(
  terms: ScheduleTerms,
  initialCharge: string,
): RecurringSchedule {
  requireRecord(terms, 'schedule');
  const currency = readFrozenCurrency(terms.currency);
  return readRecurringSchedule({
    ...terms,
    currency,
    prices: [
      {
        effectiveFrom: terms.start,
        amount: chargeAmount(initialCharge, currency),
      },
    ],
    lifecycle: [],
  });
}

/** Decode stored schedule data once. The returned schedule is safe to reuse for projections. */
export function readRecurringSchedule(
  record: ScheduleRecord,
): RecurringSchedule {
  requireRecord(record, 'schedule');
  const start = civilDate(record.start, 'start');
  const end =
    record.end === undefined ? undefined : civilDate(record.end, 'end');
  if (end !== undefined && end < start) {
    fail('date_order', 'end', 'Plan end cannot precede its start.');
  }
  const cadence = requireCadence(record.cadence);
  const terms = {
    planId: requireText(record.planId, 'planId'),
    businessId: requireText(record.businessId, 'businessId'),
    customerId: requireText(record.customerId, 'customerId'),
    description: requireText(record.description, 'description'),
    currency: readFrozenCurrency(record.currency),
    start,
    ...(end === undefined ? {} : { end }),
    cadence,
    due: readDueRule(record.due, cadence),
  };
  const lastIndex = lastEligibleIndex(terms);
  if (lastIndex < 0) {
    fail(
      'date_range',
      'start',
      'The calendar must contain at least one complete period.',
    );
  }
  if (
    !Array.isArray(record.prices) ||
    record.prices.length < 1 ||
    record.prices.length > lastIndex + 1
  ) {
    fail(
      'invalid_schedule',
      'prices',
      'Expected one initial price and at most one version per eligible boundary.',
    );
  }
  const prices: PriceVersion[] = [];
  for (const version of record.prices) {
    requireRecord(version, 'price');
    const effectiveFrom = civilDate(
      version.effectiveFrom,
      'price.effectiveFrom',
    );
    const previous = prices.at(-1);
    if (
      previous
        ? effectiveFrom <= previous.effectiveFrom
        : effectiveFrom !== start
    ) {
      fail(
        'invalid_schedule',
        'prices',
        'Prices must start at the anchor and be strictly ordered.',
      );
    }
    requireBoundary(terms, effectiveFrom, lastIndex);
    prices.push(
      Object.freeze({
        effectiveFrom,
        amount: postedAmount(
          version.amount,
          terms.currency,
          'positive',
          'price.amount',
        ),
      }),
    );
  }
  if (
    !Array.isArray(record.lifecycle) ||
    record.lifecycle.length > MAX_CIVIL_DAY_OFFSET + 1
  ) {
    fail(
      'invalid_schedule',
      'lifecycle',
      'Expected ordered lifecycle changes.',
    );
  }
  const lifecycle: LifecycleChange[] = [];
  for (const change of record.lifecycle) {
    requireRecord(change, 'lifecycle');
    const effectiveFrom = civilDate(
      change.effectiveFrom,
      'lifecycle.effectiveFrom',
    );
    const previous = lifecycle.at(-1);
    if (previous && effectiveFrom <= previous.effectiveFrom) {
      fail(
        'invalid_schedule',
        'lifecycle',
        'Lifecycle effective dates must be strictly ordered.',
      );
    }
    requirePlanTransition(previous?.state ?? 'active', change.state);
    lifecycle.push(Object.freeze({ effectiveFrom, state: change.state }));
  }
  return freezeSchedule({
    ...terms,
    prices: Object.freeze(prices),
    lifecycle: Object.freeze(lifecycle),
  });
}

function effectiveIndex(
  history: readonly { readonly effectiveFrom: string }[],
  date: CivilDate,
): number {
  let first = 0;
  let end = history.length;
  while (first < end) {
    const middle = first + Math.floor((end - first) / 2);
    if (history[middle]!.effectiveFrom <= date) first = middle + 1;
    else end = middle;
  }
  return first - 1;
}

function stateOn(schedule: RecurringSchedule, date: CivilDate): PlanState {
  return (
    schedule.lifecycle[effectiveIndex(schedule.lifecycle, date)]?.state ??
    'active'
  );
}

/** Call after reconciling through today. Changes affect eligibility beginning tomorrow. */
export function changePlanState(
  schedule: RecurringSchedule,
  nextState: PlanState,
  businessToday: string,
): RecurringSchedule {
  requireValidatedSchedule(schedule);
  const effectiveFrom = addDays(businessToday, 1);
  const latest = schedule.lifecycle.at(-1);
  if (latest && effectiveFrom < latest.effectiveFrom) {
    fail(
      'date_order',
      'businessToday',
      'A lifecycle change cannot predate the latest change.',
    );
  }
  requirePlanTransition(latest?.state ?? 'active', nextState);
  const history =
    latest?.effectiveFrom === effectiveFrom
      ? schedule.lifecycle.slice(0, -1)
      : [...schedule.lifecycle];
  if ((history.at(-1)?.state ?? 'active') !== nextState) {
    history.push(Object.freeze({ effectiveFrom, state: nextState }));
  }
  return freezeSchedule({ ...schedule, lifecycle: Object.freeze(history) });
}

export function addPriceVersion(
  schedule: RecurringSchedule,
  version: PriceVersion,
  businessToday: string,
  materialisedStarts: readonly string[],
): RecurringSchedule {
  requireValidatedSchedule(schedule);
  requireRecord(version, 'price');
  const effectiveFrom = civilDate(version.effectiveFrom, 'price.effectiveFrom');
  requireBoundary(schedule, effectiveFrom, lastEligibleIndex(schedule));
  if (
    effectiveFrom <= civilDate(businessToday, 'businessToday') ||
    stateOn(schedule, effectiveFrom) !== 'active'
  ) {
    fail(
      'invalid_price_boundary',
      'effectiveFrom',
      'A price change needs a future active period.',
    );
  }
  const previousIndex = effectiveIndex(schedule.prices, effectiveFrom);
  if (schedule.prices[previousIndex]?.effectiveFrom === effectiveFrom) {
    fail(
      'invalid_price_boundary',
      'effectiveFrom',
      'This boundary already has a price version.',
    );
  }
  const nextVersion = schedule.prices[previousIndex + 1];
  if (
    !Array.isArray(materialisedStarts) ||
    materialisedStarts.length > MAX_RECURRING_PERIODS
  ) {
    fail(
      'invalid_schedule',
      'materialisedStarts',
      'Expected a bounded list of materialised starts.',
    );
  }
  for (const value of materialisedStarts) {
    const start = civilDate(value, 'materialisedStart');
    if (
      start >= effectiveFrom &&
      (!nextVersion || start < nextVersion.effectiveFrom)
    ) {
      fail(
        'frozen_period',
        'effectiveFrom',
        'This price would affect an already materialised period.',
      );
    }
  }
  const amount = chargeAmount(version.amount, schedule.currency);
  const prices = [...schedule.prices];
  prices.splice(previousIndex + 1, 0, Object.freeze({ effectiveFrom, amount }));
  return freezeSchedule({ ...schedule, prices: Object.freeze(prices) });
}

function periodDueDate(
  schedule: RecurringSchedule,
  start: CivilDate,
  endInclusive: CivilDate,
): CivilDate {
  if (schedule.due.kind === 'end_of_period') return endInclusive;
  const { day } = schedule.due;
  if (schedule.cadence === 'weekly') {
    return addDays(start, (day - isoWeekday(start) + 7) % 7);
  }
  const thisMonth = monthDueDay(start, day);
  if (thisMonth >= start) return thisMonth;
  const nextMonth = monthDueDay(addMonths(start, 1), day);
  return nextMonth <= endInclusive ? nextMonth : endInclusive;
}

function monthDueDay(date: CivilDate, day: number): CivilDate {
  const lastDay = Number(lastDayOfMonth(date).slice(8));
  return civilDate(
    `${date.slice(0, 7)}-${String(Math.min(day, lastDay)).padStart(2, '0')}`,
  );
}

function project(
  schedule: RecurringSchedule,
  index: number,
): ProjectedPeriod | null {
  const start = boundary(schedule, index);
  if (stateOn(schedule, start) !== 'active') return null;
  return periodDefinition(schedule, index, start);
}

function periodDefinition(
  schedule: RecurringSchedule,
  index: number,
  start: CivilDate,
): ProjectedPeriod {
  const endExclusive = boundary(schedule, index + 1);
  const endInclusive = addDays(endExclusive, -1);
  const price = schedule.prices[effectiveIndex(schedule.prices, start)]!;
  return Object.freeze({
    planId: schedule.planId,
    businessId: schedule.businessId,
    customerId: schedule.customerId,
    description: schedule.description,
    currency: schedule.currency,
    cadence: schedule.cadence,
    index,
    start,
    endExclusive,
    endInclusive,
    dueDate: periodDueDate(schedule, start, endInclusive),
    amount: price.amount,
    priceEffectiveFrom: price.effectiveFrom,
  });
}

/** Calendar and price definition for a previously materialised period, including paused starts. */
export function materialisedPeriodDefinition(
  schedule: RecurringSchedule,
  index: number,
): ProjectedPeriod | null {
  requireValidatedSchedule(schedule);
  requireInteger(index, 0, MAX_RECURRING_PERIODS, 'invalid_schedule', 'index');
  return index <= lastEligibleIndex(schedule)
    ? periodDefinition(schedule, index, boundary(schedule, index))
    : null;
}

/** Select a specific grid index, including an explicitly requested future period. */
export function recurringPeriod(
  schedule: RecurringSchedule,
  index: number,
): ProjectedPeriod | null {
  requireValidatedSchedule(schedule);
  requireInteger(index, 0, MAX_RECURRING_PERIODS, 'invalid_schedule', 'index');
  return index <= lastEligibleIndex(schedule) ? project(schedule, index) : null;
}

export function recurringPage(
  schedule: RecurringSchedule,
  cutoff: string,
  fromIndex = 0,
  limit = MAX_PERIODS_PER_PAGE,
): Readonly<{ periods: readonly ProjectedPeriod[]; nextIndex: number | null }> {
  requireInteger(
    fromIndex,
    0,
    MAX_RECURRING_PERIODS,
    'invalid_schedule',
    'fromIndex',
  );
  const { periods, nextIndex } = recurringBatch(
    schedule,
    cutoff,
    fromIndex,
    limit,
  );
  return Object.freeze({ periods, nextIndex });
}

/** Track every inspected grid position, including paused gaps and the final page. */
export function recurringBatch(
  schedule: RecurringSchedule,
  cutoff: string,
  fromIndex = 0,
  limit = MAX_PERIODS_PER_PAGE,
): Readonly<{
  periods: readonly ProjectedPeriod[];
  nextIndex: number | null;
  cursor: number;
}> {
  requireValidatedSchedule(schedule);
  requireInteger(
    fromIndex,
    0,
    MAX_RECURRING_PERIODS + 1,
    'invalid_schedule',
    'fromIndex',
  );
  requireInteger(limit, 1, MAX_PERIODS_PER_PAGE, 'invalid_schedule', 'limit');
  const through = civilDate(cutoff, 'cutoff');
  const lastIndex = Math.min(
    lastEligibleIndex(schedule),
    boundaryAtOrBefore(schedule, through),
  );
  const end = Math.min(fromIndex + limit, lastIndex + 1);
  const periods: ProjectedPeriod[] = [];
  for (let index = fromIndex; index < end; index += 1) {
    const period = project(schedule, index);
    if (period) periods.push(period);
  }
  return Object.freeze({
    periods: Object.freeze(periods),
    nextIndex: end <= lastIndex ? end : null,
    cursor: Math.max(fromIndex, end),
  });
}
