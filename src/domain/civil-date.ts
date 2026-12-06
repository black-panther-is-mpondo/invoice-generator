import { fail, requireInteger, requireRecord } from './errors';

declare const civilDateBrand: unique symbol;
export type CivilDate = string & { readonly [civilDateBrand]: true };

export const DEFAULT_PAYMENT_TERM_DAYS = 2;
export const MAX_CIVIL_DATE = '9999-12-31' as CivilDate;
export const MAX_CIVIL_DAY_OFFSET = 3_652_058;
const MONTHS_IN_RANGE = 119_987;
const MILLISECONDS_PER_DAY = 86_400_000;

function monthLength(year: number, month: number): number {
  if (month === 2) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function civilDate(value: unknown, field = 'date'): CivilDate {
  if (
    typeof value !== 'string' ||
    value.length !== 10 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    fail(
      'invalid_date',
      field,
      'Expected an ISO civil date in YYYY-MM-DD form.',
    );
  }
  const [year, month, day] = dateParts(value);
  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > monthLength(year, month)
  ) {
    fail(
      'invalid_date',
      field,
      'Expected a Gregorian date in years 0001 through 9999.',
    );
  }
  return value as CivilDate;
}

function dateParts(date: string): readonly [number, number, number] {
  return [
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)),
    Number(date.slice(8, 10)),
  ];
}

function utcDay(date: CivilDate): Date {
  const [year, month, day] = dateParts(date);
  const result = new Date(0);
  result.setUTCFullYear(year, month - 1, day);
  return result;
}

function fromParts(year: number, month: number, day: number): CivilDate {
  if (year < 1 || year > 9999) {
    fail(
      'date_range',
      'date',
      'Calendar result falls outside years 0001 through 9999.',
    );
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` as CivilDate;
}

export function compareCivilDates(left: string, right: string): -1 | 0 | 1 {
  const first = civilDate(left, 'left');
  const second = civilDate(right, 'right');
  return first === second ? 0 : first < second ? -1 : 1;
}

export function addDays(date: string, days: number): CivilDate {
  const result = utcDay(civilDate(date));
  result.setUTCDate(
    result.getUTCDate() +
      requireInteger(
        days,
        -MAX_CIVIL_DAY_OFFSET,
        MAX_CIVIL_DAY_OFFSET,
        'date_range',
        'days',
      ),
  );
  return fromParts(
    result.getUTCFullYear(),
    result.getUTCMonth() + 1,
    result.getUTCDate(),
  );
}

export function daysBetween(start: string, end: string): number {
  return (
    (utcDay(civilDate(end)).getTime() - utcDay(civilDate(start)).getTime()) /
    MILLISECONDS_PER_DAY
  );
}

export function monthsBetween(start: string, end: string): number {
  const [startYear, startMonth] = dateParts(civilDate(start));
  const [endYear, endMonth] = dateParts(civilDate(end));
  return (endYear - startYear) * 12 + endMonth - startMonth;
}

/** Apply offsets to the original anchor. A year is an offset of twelve months. */
export function addMonths(anchor: string, months: number): CivilDate {
  const [year, month, day] = dateParts(civilDate(anchor));
  const index =
    year * 12 +
    month -
    1 +
    requireInteger(
      months,
      -MONTHS_IN_RANGE,
      MONTHS_IN_RANGE,
      'date_range',
      'months',
    );
  const targetYear = Math.floor(index / 12);
  const targetMonth = index - targetYear * 12 + 1;
  return fromParts(
    targetYear,
    targetMonth,
    Math.min(day, monthLength(targetYear, targetMonth)),
  );
}

export function lastDayOfMonth(date: string): CivilDate {
  const [year, month] = dateParts(civilDate(date));
  return fromParts(year, month, monthLength(year, month));
}

export function isoWeekday(date: string): number {
  return utcDay(civilDate(date)).getUTCDay() || 7;
}

export type InvoiceTerms =
  | Readonly<{ kind: 'calendar_days'; days?: number }>
  | Readonly<{ kind: 'explicit'; dueDate: string }>
  | Readonly<{ kind: 'recurring'; periodDueDate: string }>;

export function invoiceDueDate(
  issueDate: string,
  terms: InvoiceTerms = { kind: 'calendar_days' },
): CivilDate {
  const issue = civilDate(issueDate, 'issueDate');
  requireRecord(terms, 'terms');
  switch (terms.kind) {
    case 'recurring':
      return civilDate(terms.periodDueDate, 'periodDueDate');
    case 'explicit': {
      const due = civilDate(terms.dueDate, 'dueDate');
      if (due < issue) {
        fail(
          'date_order',
          'dueDate',
          'An explicit due date cannot precede issue.',
        );
      }
      return due;
    }
    case 'calendar_days': {
      const days =
        terms.days === undefined ? DEFAULT_PAYMENT_TERM_DAYS : terms.days;
      return addDays(
        issue,
        requireInteger(
          days,
          0,
          MAX_CIVIL_DAY_OFFSET,
          'date_range',
          'terms.days',
        ),
      );
    }
    default:
      fail(
        'invalid_input',
        'terms.kind',
        'Expected calendar, explicit or recurring terms.',
      );
  }
}

export function paymentReceivedDate(
  receivedDate: string,
  businessToday: string,
): CivilDate {
  const received = civilDate(receivedDate, 'receivedDate');
  if (received > civilDate(businessToday, 'businessToday')) {
    fail(
      'date_order',
      'receivedDate',
      'Payment received date cannot be after business today.',
    );
  }
  return received;
}
