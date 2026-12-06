import Decimal from 'decimal.js';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CURRENCY_CODE,
  DEFAULT_DISPLAY_LOCALE,
  getCurrency,
  readFrozenCurrency,
  SUPPORTED_CURRENCIES,
} from './currency';
import { DomainError } from './errors';
import {
  aggregateMoney,
  canonicalEditable,
  negatePosted,
  postedAmount,
} from './money';

const zar = getCurrency('ZAR');

describe('currency metadata', () => {
  it.each([
    ['JPY', 0],
    ['ZAR', 2],
    ['USD', 2],
    ['EUR', 2],
    ['GBP', 2],
    ['KWD', 3],
    ['CLF', 4],
    ['UYW', 4],
    ['XCG', 2],
    ['ZWG', 2],
  ])('maps %s to %i minor digits', (code, scale) => {
    expect(getCurrency(code)).toEqual({ code, scale });
  });

  it.each([
    'zar',
    'ZAR ',
    'ZZZ',
    'BGN',
    'XTS',
    'XXX',
    'XAU',
    'XAD',
    'USN',
    'VED',
    'ZWL',
    null,
  ])('rejects unsupported new currency %s', (code) =>
    expect(() => getCurrency(code)).toThrow(
      expect.objectContaining({ code: 'unsupported_currency' }),
    ),
  );

  it('provides sorted immutable catalogue entries and defaults', () => {
    const codes = SUPPORTED_CURRENCIES.map(({ code }) => code);
    expect(codes).toEqual([...new Set(codes)].sort());
    expect(codes).toHaveLength(156);
    expect(Object.isFrozen(SUPPORTED_CURRENCIES)).toBe(true);
    expect(Object.isFrozen(getCurrency(DEFAULT_CURRENCY_CODE))).toBe(true);
    expect([DEFAULT_CURRENCY_CODE, DEFAULT_DISPLAY_LOCALE]).toEqual([
      'ZAR',
      'en-ZA',
    ]);
  });

  it('retains a retired code and a different historical scale', () => {
    expect(
      postedAmount('1.1230', readFrozenCurrency({ code: 'ZWL', scale: 3 })),
    ).toBe('1.123');
    expect(
      postedAmount('4', readFrozenCurrency({ code: 'ZAR', scale: 0 })),
    ).toBe('4');
    expect(postedAmount('4', zar)).toBe('4.00');
  });

  it.each([
    [{ code: 'ZAR', scale: 5 }, 'currency.scale'],
    [{ code: 'ZAR', scale: -1 }, 'currency.scale'],
    [{ code: 'ZAR', scale: '2' }, 'currency.scale'],
    [{ code: 'ZAR', scale: 0.5 }, 'currency.scale'],
    [{ code: 'zar', scale: 2 }, 'currency.code'],
    [{ code: 'ZA', scale: 2 }, 'currency.code'],
    [{ code: 123, scale: 2 }, 'currency.code'],
    [null, 'currency'],
  ])('rejects malformed frozen metadata %j', (value, field) => {
    expect(() => readFrozenCurrency(value)).toThrow(
      expect.objectContaining({ field }),
    );
  });
});

describe('exact values', () => {
  it.each([
    null,
    undefined,
    1.005,
    true,
    [],
    {},
    '',
    '-',
    '+1',
    '--1',
    '00',
    '01.0',
    '.1',
    '1.',
    '1e2',
    '1,000',
    'NaN',
    'Infinity',
    ' 1',
    '1\n',
    '١',
  ])('rejects invalid decimal %j', (value) => {
    try {
      canonicalEditable(value);
      expect.unreachable('Accepted an invalid decimal');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect(error).toMatchObject({
        name: 'DomainError',
        field: 'value',
        code: 'invalid_decimal',
      });
    }
  });

  it.each([
    ['1.230000', '1.23'],
    ['-0.000000', '0'],
    ['999999999999999999.999999', '999999999999999999.999999'],
    ['-0.000001', '-0.000001'],
  ])('canonicalises editable %s as %s', (input, expected) => {
    expect(canonicalEditable(input)).toBe(expected);
  });

  it.each(['1000000000000000000', '0.0000000', '8'.repeat(1_000)])(
    'rejects editable overflow',
    (input) => {
      expect(() => canonicalEditable(input)).toThrow(
        expect.objectContaining({ code: 'decimal_limit' }),
      );
    },
  );

  it('canonicalises posted scale, redundant zeros and signed zero', () => {
    expect(postedAmount('7.450000', zar)).toBe('7.45');
    expect(postedAmount('7' + '.' + '0'.repeat(62), zar)).toBe('7.00');
    expect(postedAmount('-0.0000', zar)).toBe('0.00');
    expect(negatePosted('5.50', zar)).toBe('-5.50');
    expect(negatePosted('-5.50', zar)).toBe('5.50');
    expect(negatePosted('0', zar)).toBe('0.00');
    expect(postedAmount('2.0', getCurrency('JPY'))).toBe('2');
    expect(postedAmount('0.0042', getCurrency('CLF'))).toBe('0.0042');
  });

  it.each([
    ['7.' + '0'.repeat(63), 'signed', 'decimal_limit'],
    ['1000000000000000000000000', 'signed', 'amount_overflow'],
    ['0.001', 'signed', 'excess_precision'],
    ['-0', 'nonnegative', 'amount_sign'],
    ['-1', 'positive', 'amount_sign'],
    ['0.00', 'positive', 'amount_sign'],
  ] as const)('rejects posted %s under %s policy', (value, sign, code) => {
    expect(() => postedAmount(value, zar, sign)).toThrow(
      expect.objectContaining({ code }),
    );
  });

  it('uses its own context even when a caller changes global Decimal defaults', () => {
    const original = Decimal.precision;
    try {
      Decimal.set({ precision: 2 });
      expect(canonicalEditable('123456789.123456')).toBe('123456789.123456');
    } finally {
      Decimal.set({ precision: original });
    }
  });

  it('starts from library defaults even after another library configures Decimal', async () => {
    const { minE, maxE, precision, rounding, toExpNeg } = Decimal;
    try {
      Decimal.set({
        minE: -2,
        maxE: 2,
        precision: 2,
        rounding: Decimal.ROUND_DOWN,
        toExpNeg: -1,
      });
      vi.resetModules();
      const { calculateInvoice } = await import('./invoice');
      expect(
        calculateInvoice(zar, [{ quantity: '1000', unitRate: '0.001005' }])
          .total,
      ).toBe('1.01');
    } finally {
      Decimal.set({ minE, maxE, precision, rounding, toExpNeg });
    }
  });

  it('aggregates a stream across the posted bound with exact signed carry and cancellation', () => {
    const largest = '999999999999999999999999.99';
    function* entries() {
      for (const amount of [largest, largest, '0.02', '-0.01'])
        yield { currency: zar, amount };
    }
    expect(aggregateMoney(zar, entries())).toEqual({
      currency: zar,
      amount: '1999999999999999999999999.99',
    });
    expect(
      aggregateMoney(zar, [{ currency: zar, amount: '-0.01' }]).amount,
    ).toBe('-0.01');
    expect(aggregateMoney(zar, []).amount).toBe('0.00');
    expect(aggregateMoney(getCurrency('JPY'), []).amount).toBe('0');
    expect(() => aggregateMoney(zar, {} as never)).toThrow(
      expect.objectContaining({ field: 'entries' }),
    );
  });

  it.each([getCurrency('USD'), readFrozenCurrency({ code: 'ZAR', scale: 3 })])(
    'refuses to add different currencies or scales %j',
    (currency) => {
      expect(() => aggregateMoney(zar, [{ currency, amount: '1' }])).toThrow(
        expect.objectContaining({ code: 'currency_mismatch' }),
      );
    },
  );
});
