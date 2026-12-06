import { describe, expect, it } from 'vitest';
import {
  draftTermDays,
  evaluateDueDate,
  evaluateInvoice,
  exactNumber,
  invoiceMoney,
} from './invoice-editor';

describe('invoice editor presentation values', () => {
  it.each([
    ['ZAR', '0.335', '0.68'],
    ['JPY', '1.5', '4'],
    ['KWD', '0.0025', '0.006'],
    ['CLF', '0.00015', '0.0004'],
  ])(
    'calculates %s per line before summing and shows the currency code',
    (currencyCode, unitRate, total) => {
      const line = { description: 'Fictional work', quantity: '1', unitRate };
      const result = evaluateInvoice({
        currencyCode,
        lines: [line, line],
        discount: { kind: 'none' },
      });
      expect(result.calculation?.total).toBe(total);
      expect(invoiceMoney(total, result.calculation!.currency, 'en-GB')).toBe(
        `${currencyCode} ${total}`,
      );
    },
  );

  it('formats very large values and fractional digits without losing precision', () => {
    expect(exactNumber('999999999999999999999999.123456', 'en-GB')).toBe(
      '999,999,999,999,999,999,999,999.123456',
    );
    expect(exactNumber('1234.050000', 'de-DE')).toBe('1.234,050000');
    expect(exactNumber('10.123456', 'ar-EG')).toBe('١٠٫١٢٣٤٥٦');
  });

  it.each([
    ['0', '1', 'amount_sign'],
    ['1', '-1', 'amount_sign'],
    ['1', '1e2', 'invalid_decimal'],
    ['1', '0.0000001', 'decimal_limit'],
    ['1', '1000000000000000000', 'decimal_limit'],
    ['10000000000000', '10000000000000', 'amount_overflow'],
  ])(
    'returns no totals for invalid values %s and %s',
    (quantity, unitRate, code) => {
      const outcome = evaluateInvoice({
        currencyCode: 'ZAR',
        lines: [{ description: 'Fictional work', quantity, unitRate }],
        discount: { kind: 'none' },
      });
      expect(outcome.calculation).toBeUndefined();
      expect(outcome.error?.code).toBe(code);
    },
  );

  it('enforces line count and discount limits through the domain', () => {
    const line = {
      description: 'Fictional work',
      quantity: '1',
      unitRate: '1',
    };
    const input = { currencyCode: 'ZAR', discount: { kind: 'none' as const } };
    const lines = Array.from({ length: 1000 }, () => line);
    expect(evaluateInvoice({ ...input, lines }).calculation?.total).toBe(
      '1000.00',
    );
    expect(
      evaluateInvoice({ ...input, lines: [...lines, line] }).error?.code,
    ).toBe('line_count');
    expect(
      evaluateInvoice({
        ...input,
        lines: [line],
        discount: { kind: 'fixed', amount: '1.005' },
      }).error?.code,
    ).toBe('invalid_discount');
    expect(
      evaluateInvoice({
        ...input,
        lines: [line],
        discount: { kind: 'percentage', amount: '100.000001' },
      }).error?.code,
    ).toBe('invalid_discount');
  });

  it('keeps inherited, explicit and custom civil terms distinct', () => {
    expect(evaluateDueDate('2024-02-28', undefined, 2).date).toBe('2024-03-01');
    expect(
      evaluateDueDate('0001-01-01', { kind: 'calendar_days', days: 0 }, 2).date,
    ).toBe('0001-01-01');
    expect(
      evaluateDueDate(
        '9999-12-31',
        { kind: 'explicit', dueDate: '9999-12-31' },
        2,
      ).date,
    ).toBe('9999-12-31');
    expect(evaluateDueDate('9999-12-31', undefined, 2).error?.code).toBe(
      'date_range',
    );
    expect(
      evaluateDueDate(
        '2024-02-29',
        { kind: 'explicit', dueDate: '2024-02-28' },
        2,
      ).error?.code,
    ).toBe('date_order');
    expect(draftTermDays('3652058')).toBe(3652058);
    expect(draftTermDays('3652059')).toBeUndefined();
    expect(draftTermDays('')).toBeUndefined();
  });
});
