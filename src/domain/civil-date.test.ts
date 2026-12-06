import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  civilDate,
  compareCivilDates,
  daysBetween,
  invoiceDueDate,
  isoWeekday,
  lastDayOfMonth,
  monthsBetween,
  paymentReceivedDate,
} from './civil-date';
import type { InvoiceTerms } from './civil-date';

describe('Gregorian civil dates', () => {
  it.each([
    null,
    20260101,
    '',
    '2026-3-01',
    '2026-01-1',
    '0000-01-01',
    '10000-01-01',
    '2026-00-01',
    '2026-13-01',
    '2026-01-00',
    '2026-04-31',
    '2026-01-32',
    '1900-02-29',
    '2100-02-29',
    '2026-01-01T00:00:00Z',
    '2026-01-1\n',
    '2026-01-01 ',
  ])('rejects invalid date %j', (value) =>
    expect(() => civilDate(value)).toThrow(
      expect.objectContaining({ code: 'invalid_date' }),
    ),
  );

  it.each([
    ['0001-01-01', 1, '0001-01-02'],
    ['0099-12-31', 1, '0100-01-01'],
    ['1900-02-28', 1, '1900-03-01'],
    ['2000-02-28', 1, '2000-02-29'],
    ['2024-02-29', 1, '2024-03-01'],
    ['2026-03-07', 2, '2026-03-09'],
    ['2026-10-31', 2, '2026-11-02'],
    ['2026-12-31', 2, '2027-01-02'],
    ['2011-12-29', 1, '2011-12-30'],
    ['9999-12-31', -3_652_058, '0001-01-01'],
  ] as const)(
    'adds civil days from %s with offset %i',
    (start, days, expected) => {
      expect(addDays(start, days)).toBe(expected);
      expect(daysBetween(start, expected)).toBe(days);
    },
  );

  it.each([
    ['2023-01-31', 1, '2023-02-28'],
    ['2024-01-31', 1, '2024-02-29'],
    ['2024-01-31', 2, '2024-03-31'],
    ['2024-02-29', 12, '2025-02-28'],
    ['2024-02-29', 48, '2028-02-29'],
    ['2025-11-30', 3, '2026-02-28'],
    ['2026-01-31', -2, '2025-11-30'],
    ['0001-01-31', 119_987, '9999-12-31'],
  ] as const)(
    'offsets %s by %i original-anchor months',
    (date, months, expected) => {
      expect(addMonths(date, months)).toBe(expected);
      expect(monthsBetween(date, expected)).toBe(months);
    },
  );

  it('compares, finds weekdays and locates the last day of a month', () => {
    expect(compareCivilDates('2000-02-29', '2000-02-29')).toBe(0);
    expect(compareCivilDates('2026-12-31', '2027-01-01')).toBe(-1);
    expect(compareCivilDates('2027-01-01', '2026-12-31')).toBe(1);
    expect(lastDayOfMonth('2026-06-01')).toBe('2026-06-30');
    expect(lastDayOfMonth('2400-02-11')).toBe('2400-02-29');
    expect(isoWeekday('2026-03-08')).toBe(7);
    expect(isoWeekday('0001-01-01')).toBe(1);
  });

  it.each([
    () => addDays('0001-01-01', -1),
    () => addDays('9999-12-31', 1),
    () => addDays('2026-01-01', 1.5),
    () => addDays('2026-01-01', Infinity),
    () => addMonths('0001-01-31', -1),
    () => addMonths('9999-12-31', 1),
    () => addMonths('2026-01-01', 1_000_000),
  ])('rejects out-of-range calendar arithmetic', (operation) => {
    expect(operation).toThrow(expect.objectContaining({ code: 'date_range' }));
  });
});

describe('invoice terms and receipt dates', () => {
  it('defaults to two calendar days and accepts explicit, configured, and inherited dates', () => {
    expect(invoiceDueDate('2026-10-31')).toBe('2026-11-02');
    expect(
      invoiceDueDate('2026-01-02', { kind: 'calendar_days', days: 0 }),
    ).toBe('2026-01-02');
    expect(
      invoiceDueDate('2026-01-02', { kind: 'calendar_days', days: 30 }),
    ).toBe('2026-02-01');
    expect(
      invoiceDueDate('2026-02-02', { kind: 'explicit', dueDate: '2026-02-02' }),
    ).toBe('2026-02-02');
    expect(
      invoiceDueDate('2026-04-01', {
        kind: 'recurring',
        periodDueDate: '2026-01-31',
      }),
    ).toBe('2026-01-31');
  });

  it.each([
    [{ kind: 'explicit', dueDate: '2026-01-01' }, 'date_order'],
    [{ kind: 'explicit', dueDate: '2026-02-30' }, 'invalid_date'],
    [{ kind: 'calendar_days', days: -1 }, 'date_range'],
    [{ kind: 'calendar_days', days: null }, 'date_range'],
    [{ kind: 'calendar_days', days: '2' }, 'date_range'],
    [{ kind: 'business_days' }, 'invalid_input'],
  ])('rejects invalid terms %j', (terms, code) => {
    expect(() => invoiceDueDate('2026-01-02', terms as InvoiceTerms)).toThrow(
      expect.objectContaining({ code }),
    );
  });

  it('accepts earlier and same-day payments and rejects dates after business today', () => {
    expect(paymentReceivedDate('2025-12-19', '2026-01-01')).toBe('2025-12-19');
    expect(paymentReceivedDate('2026-01-01', '2026-01-01')).toBe('2026-01-01');
    expect(() => paymentReceivedDate('2026-01-02', '2026-01-01')).toThrow(
      expect.objectContaining({ code: 'date_order' }),
    );
    expect(() => invoiceDueDate('9999-12-31')).toThrow(
      expect.objectContaining({ code: 'date_range' }),
    );
  });
});
