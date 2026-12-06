import type { DraftInput, DraftTerms, FrozenCurrency } from './ledger';
import { invoiceDueDate, MAX_CIVIL_DAY_OFFSET } from '../domain/civil-date';
import { getCurrency } from '../domain/currency';
import { DomainError } from '../domain/errors';
import { calculateInvoice } from '../domain/invoice';

const formats = new Map<
  string,
  { integer: Intl.NumberFormat; point: string; digits: string[] }
>();

export function exactNumber(value: string, locale: string) {
  let format = formats.get(locale);
  if (!format) {
    const integer = new Intl.NumberFormat(locale);
    const plain = new Intl.NumberFormat(locale, { useGrouping: false });
    format = {
      integer,
      point:
        plain.formatToParts(1.1).find(({ type }) => type === 'decimal')
          ?.value ?? '.',
      digits: Array.from({ length: 10 }, (_, digit) => plain.format(digit)),
    };
    formats.set(locale, format);
  }
  const [whole = '', fraction] = value.split('.');
  const negativeFraction = whole === '-0' && Boolean(fraction?.match(/[1-9]/));
  const integer = format.integer.format(negativeFraction ? -0 : BigInt(whole));
  return fraction
    ? integer +
        format.point +
        Array.from(fraction, (digit) => format.digits[Number(digit)]).join('')
    : integer;
}

export function invoiceMoney(
  value: string,
  currency: FrozenCurrency,
  locale: string,
) {
  return currency.code + ' ' + exactNumber(value, locale);
}

export function evaluateInvoice(
  value: Pick<DraftInput, 'currencyCode' | 'lines' | 'discount'>,
) {
  try {
    return {
      calculation: calculateInvoice(
        getCurrency(value.currencyCode),
        value.lines,
        value.discount,
      ),
    };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { error };
  }
}

export function evaluateDueDate(
  issueDate: string,
  terms: DraftTerms | undefined,
  termDays: number,
) {
  try {
    const effective =
      terms?.kind === 'explicit'
        ? terms
        : {
            kind: 'calendar_days' as const,
            days: terms?.days ?? termDays,
          };
    return { date: invoiceDueDate(issueDate, effective) };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { error };
  }
}

export function draftTermDays(value: string) {
  const days = Number(value);
  return /^\d+$/.test(value) &&
    Number.isSafeInteger(days) &&
    days <= MAX_CIVIL_DAY_OFFSET
    ? days
    : undefined;
}
