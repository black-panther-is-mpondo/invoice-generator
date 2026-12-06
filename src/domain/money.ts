import Decimal from 'decimal.js';
import { readFrozenCurrency, requireSameCurrency } from './currency';
import type { Currency } from './currency';
import { fail, requireRecord } from './errors';

export const EDITABLE_INTEGRAL_DIGITS = 18;
export const EDITABLE_FRACTIONAL_DIGITS = 6;
export const POSTED_INTEGRAL_DIGITS = 24;
export const MAX_POSTED_INPUT_LENGTH = 64;

const FinancialDecimal = Decimal.clone({
  defaults: true,
  precision: 80,
  rounding: Decimal.ROUND_HALF_UP,
});
const hundred = new FinancialDecimal('100');
const decimalPattern = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?(?![\s\S])/;

type Sign = 'signed' | 'nonnegative' | 'positive';

function decimalParts(value: unknown, maxLength: number, field: string) {
  if (typeof value !== 'string') {
    fail('invalid_decimal', field, 'Expected a plain decimal string.');
  }
  if (value.length > maxLength) {
    fail('decimal_limit', field, 'Decimal input is too long.');
  }
  const match = decimalPattern.exec(value);
  if (!match) {
    fail(
      'invalid_decimal',
      field,
      'Use plain decimal digits with an optional minus and fraction.',
    );
  }
  const [, sign = '', integral = '0', fraction = ''] = match;
  return { raw: value, negative: sign === '-', integral, fraction };
}

function requireSign(
  negative: boolean,
  zero: boolean,
  sign: Sign,
  field: string,
): void {
  if ((negative && sign !== 'signed') || (zero && sign === 'positive')) {
    fail(
      'amount_sign',
      field,
      sign === 'positive'
        ? 'Expected a positive amount.'
        : 'Expected a nonnegative amount.',
    );
  }
}

// Decimal instances stay within calculation modules. Persist only the serialised results.
export function editableDecimal(
  value: unknown,
  sign: Sign,
  field: string,
): Decimal {
  const parts = decimalParts(
    value,
    EDITABLE_INTEGRAL_DIGITS + EDITABLE_FRACTIONAL_DIGITS + 2,
    field,
  );
  if (
    parts.integral.length > EDITABLE_INTEGRAL_DIGITS ||
    parts.fraction.length > EDITABLE_FRACTIONAL_DIGITS
  ) {
    fail(
      'decimal_limit',
      field,
      'Editable decimals allow 18 integral and 6 fractional digits.',
    );
  }
  const decimal = new FinancialDecimal(parts.raw);
  requireSign(parts.negative, decimal.isZero(), sign, field);
  return decimal;
}

export function canonicalEditable(value: unknown): string {
  return editableDecimal(value, 'signed', 'value').toFixed();
}

export function percentageOf(amount: Decimal, percentage: Decimal): Decimal {
  return amount.times(percentage).dividedBy(hundred);
}

export function roundedAmount(
  value: Decimal,
  currency: Currency,
  field: string,
): string {
  return postedAmount(value.toFixed(currency.scale), currency, 'signed', field);
}

export function postedAmount(
  value: unknown,
  currency: Currency,
  sign: Sign = 'signed',
  field = 'amount',
): string {
  const { scale } = readFrozenCurrency(currency);
  const parts = decimalParts(value, MAX_POSTED_INPUT_LENGTH, field);
  if (parts.integral.length > POSTED_INTEGRAL_DIGITS) {
    fail(
      'amount_overflow',
      field,
      'Posted amounts allow at most 24 integral digits.',
    );
  }
  if (/[1-9]/.test(parts.fraction.slice(scale))) {
    fail(
      'excess_precision',
      field,
      'Amount must be exact at the currency scale.',
    );
  }
  const zero = parts.integral === '0' && !/[1-9]/.test(parts.fraction);
  requireSign(parts.negative, zero, sign, field);
  const prefix = parts.negative && !zero ? '-' : '';
  const fraction = parts.fraction.slice(0, scale).padEnd(scale, '0');
  return scale === 0
    ? `${prefix}${parts.integral}`
    : `${prefix}${parts.integral}.${fraction}`;
}

export function postedDecimal(
  value: unknown,
  currency: Currency,
  sign: Sign,
  field: string,
): Decimal {
  return new FinancialDecimal(postedAmount(value, currency, sign, field));
}

export interface Money {
  readonly currency: Currency;
  readonly amount: string;
}

/** Aggregate posted entries in one frozen currency, with no posted bound on the result. */
export function aggregateMoney(
  currency: Currency,
  entries: Iterable<Money>,
): Money {
  const frozen = readFrozenCurrency(currency);
  if (!entries || typeof entries[Symbol.iterator] !== 'function') {
    fail('invalid_input', 'entries', 'Expected an iterable of posted amounts.');
  }
  let total = 0n;
  for (const entry of entries) {
    requireRecord(entry, 'entry');
    requireSameCurrency(frozen, entry.currency);
    total += BigInt(postedAmount(entry.amount, frozen).replace('.', ''));
  }
  const sign = total < 0n ? '-' : '';
  const digits = (total < 0n ? -total : total)
    .toString()
    .padStart(frozen.scale + 1, '0');
  const split = digits.length - frozen.scale;
  const amount =
    frozen.scale === 0
      ? digits
      : `${digits.slice(0, split)}.${digits.slice(split)}`;
  return Object.freeze({ currency: frozen, amount: sign + amount });
}

export function negatePosted(value: unknown, currency: Currency): string {
  const negated = postedDecimal(value, currency, 'signed', 'amount').negated();
  return postedAmount(negated.toFixed(currency.scale), currency);
}
