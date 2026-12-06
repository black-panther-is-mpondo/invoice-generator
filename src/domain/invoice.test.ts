import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { getCurrency } from './currency';
import { calculateInvoice, invoiceForFrozenCharge } from './invoice';
import type { Discount, InvoiceLine } from './invoice';

const zar = getCurrency('ZAR');
const line = (unitRate: string, quantity = '1') => ({ quantity, unitRate });

describe('invoice calculation', () => {
  it.each([
    {
      name: 'archived half-up cases',
      lines: [line('0.10', '3'), line('1.005')],
      discount: { kind: 'none' },
      lineTotals: ['0.30', '1.01'],
      subtotal: '1.31',
      deduction: '0.00',
      total: '1.31',
    },
    {
      name: 'rounds each half cent before adding',
      lines: [line('0.335'), line('0.335')],
      discount: { kind: 'none' },
      lineTotals: ['0.34', '0.34'],
      subtotal: '0.68',
      deduction: '0.00',
      total: '0.68',
    },
    {
      name: 'archived fixed discount',
      lines: [line('19.99', '2')],
      discount: { kind: 'fixed', amount: '5.555' },
      lineTotals: ['39.98'],
      subtotal: '39.98',
      deduction: '5.56',
      total: '34.42',
    },
    {
      name: 'archived 12.5 percent discount',
      lines: [line('100')],
      discount: { kind: 'percentage', amount: '12.5' },
      lineTotals: ['100.00'],
      subtotal: '100.00',
      deduction: '12.50',
      total: '87.50',
    },
    {
      name: 'rounds discount on posted subtotal',
      lines: [line('0.335'), line('0.335')],
      discount: { kind: 'percentage', amount: '12.5' },
      lineTotals: ['0.34', '0.34'],
      subtotal: '0.68',
      deduction: '0.09',
      total: '0.59',
    },
    {
      name: '100% leaves zero due',
      lines: [line('2')],
      discount: { kind: 'percentage', amount: '100' },
      lineTotals: ['2.00'],
      subtotal: '2.00',
      deduction: '2.00',
      total: '0.00',
    },
    {
      name: 'fixed exact after rounding',
      lines: [line('2')],
      discount: { kind: 'fixed', amount: '2.004' },
      lineTotals: ['2.00'],
      subtotal: '2.00',
      deduction: '2.00',
      total: '0.00',
    },
    {
      name: 'zero-rate and fractional quantity',
      lines: [line('0'), line('1.2345', '2.25')],
      discount: { kind: 'percentage', amount: '0' },
      lineTotals: ['0.00', '2.78'],
      subtotal: '2.78',
      deduction: '0.00',
      total: '2.78',
    },
  ] satisfies {
    name: string;
    lines: InvoiceLine[];
    discount: Discount;
    lineTotals: string[];
    subtotal: string;
    deduction: string;
    total: string;
  }[])(
    '$name',
    ({ lines, discount, lineTotals, subtotal, deduction, total }) => {
      const result = calculateInvoice(zar, lines, discount);
      expect(result.lines.map((resultLine) => resultLine.total)).toEqual(
        lineTotals,
      );
      expect(result).toMatchObject({
        currency: zar,
        subtotal,
        discount: deduction,
        total,
      });
    },
  );

  it.each([
    ['JPY', '1.5', '2'],
    ['KWD', '1.2335', '1.234'],
    ['UYW', '0.00125', '0.0013'],
    ['ZAR', '1.004999', '1.00'],
  ])('rounds %s rate %s to %s', (code, rate, expected) => {
    expect(calculateInvoice(getCurrency(code), [line(rate)]).total).toBe(
      expected,
    );
  });

  it('preserves meaningful input precision and order without reading supplied totals', () => {
    const lines = Object.freeze([
      Object.freeze({ ...line('0.005100', '1.200000'), total: '100' }),
      Object.freeze(line('0')),
    ]);
    const result = calculateInvoice(zar, lines);
    expect(result.lines).toEqual([
      { quantity: '1.2', unitRate: '0.0051', total: '0.01' },
      { quantity: '1', unitRate: '0', total: '0.00' },
    ]);
    expect(Object.isFrozen(result.lines[0])).toBe(true);
    expect(Object.isFrozen(result.lines)).toBe(true);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  it('matches the archived result for 50 fractional lines and scales to 1,000', () => {
    expect(
      calculateInvoice(
        zar,
        Array.from({ length: 50 }, () => line('0.335')),
      ).total,
    ).toBe('17.00');
    expect(
      calculateInvoice(
        zar,
        Array.from({ length: 1000 }, () => line('0.335')),
      ).total,
    ).toBe('340.00');
  });

  it.each([
    [[], 'line_count'],
    [Array.from({ length: 1001 }, () => line('1')), 'line_count'],
    [null, 'line_count'],
    [[null], 'invalid_input'],
    [[line('1', '0')], 'amount_sign'],
    [[line('1', '-1')], 'amount_sign'],
    [[line('-0')], 'amount_sign'],
    [[line('-0.01')], 'amount_sign'],
    [[line('1', '0.0000001')], 'decimal_limit'],
    [[line('999999999999999999', '1000001')], 'amount_overflow'],
    [
      [line('999999999999999999', '1000000'), line('1000000')],
      'amount_overflow',
    ],
  ])('rejects invalid or out-of-bounds lines with %s', (lines, code) => {
    expect(() => calculateInvoice(zar, lines as InvoiceLine[])).toThrow(
      expect.objectContaining({ code }),
    );
  });

  it.each([
    [{ kind: 'fixed', amount: '100.005' }, 'invalid_discount'],
    [{ kind: 'fixed', amount: '-0.0' }, 'amount_sign'],
    [{ kind: 'percentage', amount: '100.000001' }, 'invalid_discount'],
    [{ kind: 'percentage', amount: '-0.01' }, 'amount_sign'],
    [{ kind: 'tiered', amount: '5' }, 'invalid_discount'],
    [{ kind: 'none', amount: '1' }, 'invalid_discount'],
    [null, 'invalid_input'],
  ])('rejects bad discount %j', (discount, code) => {
    expect(() =>
      calculateInvoice(zar, [line('100')], discount as Discount),
    ).toThrow(expect.objectContaining({ code }));
  });

  it('accepts the largest posted face value from valid editable lines', () => {
    const result = calculateInvoice(zar, [
      line('999999999999999999', '1000000'),
      line('999999.99'),
    ]);
    expect(result.subtotal).toBe('999999999999999999999999.99');
  });

  it('checks scale-specific line rounding and discount with an independent integer oracle', () => {
    const items = [
      ['1111111', '333333'],
      ['456789', '999999'],
      ['2', '499999'],
      ['222222', '0'],
      ['345678999999999123456', '23456789'],
    ] as const;
    const fromMicros = (value: string) => {
      const padded = value.padStart(7, '0');
      return `${padded.slice(0, -6)}.${padded.slice(-6)}`;
    };
    const toMinor = (value: string) => BigInt(value.replace('.', ''));
    for (const code of ['JPY', 'ZAR', 'KWD', 'CLF']) {
      const currency = getCurrency(code);
      const divisor = 10n ** BigInt(12 - currency.scale);
      const roundedLines = items.map(
        ([quantity, rate]) =>
          (BigInt(quantity) * BigInt(rate) + divisor / 2n) / divisor,
      );
      const subtotal = roundedLines.reduce((sum, amount) => sum + amount, 0n);
      const deduction = (subtotal * 31n + 400n) / 800n; // 3.875%
      const result = calculateInvoice(
        currency,
        items.map(([quantity, rate]) =>
          line(fromMicros(rate), fromMicros(quantity)),
        ),
        { kind: 'percentage', amount: '3.875' },
      );
      expect(result.lines.map(({ total }) => toMinor(total))).toEqual(
        roundedLines,
      );
      expect(toMinor(result.subtotal)).toBe(subtotal);
      expect(toMinor(result.discount)).toBe(deduction);
      expect(toMinor(result.total)).toBe(subtotal - deduction);
    }
  });

  it('uses the private precision and half-up mode for calculations', () => {
    const { precision, rounding } = Decimal;
    try {
      Decimal.set({ precision: 2, rounding: Decimal.ROUND_DOWN });
      expect(calculateInvoice(zar, [line('1.005')]).total).toBe('1.01');
      expect(
        calculateInvoice(zar, [line('987654321987654321.123456')]).total,
      ).toBe('987654321987654321.12');
    } finally {
      Decimal.set({ precision, rounding });
    }
  });

  it('projects a single frozen posted charge above the editable rate bound', () => {
    const charge = '123456789012345678901234.50';
    expect(invoiceForFrozenCharge({ currency: zar, amount: charge })).toEqual({
      currency: zar,
      subtotal: charge,
      total: charge,
      discount: '0.00',
      lines: [{ quantity: '1', unitRate: charge, total: charge }],
    });
    expect(() =>
      invoiceForFrozenCharge({ currency: zar, amount: '0' }),
    ).toThrow(expect.objectContaining({ code: 'amount_sign' }));
  });
});
