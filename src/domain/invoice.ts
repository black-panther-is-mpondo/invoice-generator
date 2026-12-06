import { readFrozenCurrency } from './currency';
import type { Currency } from './currency';
import { fail, requireRecord } from './errors';
import {
  editableDecimal,
  percentageOf,
  postedAmount,
  postedDecimal,
  roundedAmount,
} from './money';
import type { Money } from './money';

export const MAX_INVOICE_LINES = 1_000;

export interface InvoiceLine {
  readonly quantity: string;
  readonly unitRate: string;
}

export type Discount =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'fixed'; amount: string }>
  | Readonly<{ kind: 'percentage'; amount: string }>;

export interface InvoiceCalculation {
  readonly currency: Currency;
  readonly lines: readonly Readonly<InvoiceLine & { total: string }>[];
  readonly subtotal: string;
  readonly discount: string;
  readonly total: string;
}

export function calculateInvoice(
  currency: Currency,
  lines: readonly InvoiceLine[],
  discount: Discount = { kind: 'none' },
): InvoiceCalculation {
  const frozen = readFrozenCurrency(currency);
  if (
    !Array.isArray(lines) ||
    lines.length === 0 ||
    lines.length > MAX_INVOICE_LINES
  ) {
    fail('line_count', 'lines', 'An invoice requires 1 through 1,000 lines.');
  }

  let subtotal = postedDecimal('0', frozen, 'nonnegative', 'subtotal');
  const calculatedLines: InvoiceCalculation['lines'][number][] = [];
  for (const [index, line] of lines.entries()) {
    const field = `lines[${index}]`;
    requireRecord(line, field);
    const quantity = editableDecimal(
      line.quantity,
      'positive',
      `${field}.quantity`,
    );
    const unitRate = editableDecimal(
      line.unitRate,
      'nonnegative',
      `${field}.unitRate`,
    );
    const total = roundedAmount(
      quantity.times(unitRate),
      frozen,
      `${field}.total`,
    );
    subtotal = subtotal.plus(total);
    calculatedLines.push(
      Object.freeze({
        quantity: quantity.toFixed(),
        unitRate: unitRate.toFixed(),
        total,
      }),
    );
  }
  const postedSubtotal = roundedAmount(subtotal, frozen, 'subtotal');

  requireRecord(discount, 'discount');
  let discountAmount = postedDecimal('0', frozen, 'nonnegative', 'discount');
  switch (discount.kind) {
    case 'none':
      if ('amount' in discount) {
        fail(
          'invalid_discount',
          'discount',
          'An invoice without a discount has no discount amount.',
        );
      }
      break;
    case 'fixed':
      discountAmount = editableDecimal(
        discount.amount,
        'nonnegative',
        'discount.amount',
      );
      break;
    case 'percentage': {
      const percentage = editableDecimal(
        discount.amount,
        'nonnegative',
        'discount.amount',
      );
      if (percentage.gt('100')) {
        fail(
          'invalid_discount',
          'discount.amount',
          'Discount percentage cannot exceed 100.',
        );
      }
      discountAmount = percentageOf(subtotal, percentage);
      break;
    }
    default:
      fail(
        'invalid_discount',
        'discount.kind',
        'Expected none, fixed or percentage.',
      );
  }
  const postedDiscount = roundedAmount(discountAmount, frozen, 'discount');
  if (subtotal.lt(postedDiscount)) {
    fail(
      'invalid_discount',
      'discount.amount',
      'Rounded discount cannot exceed the subtotal.',
    );
  }
  const total = roundedAmount(subtotal.minus(postedDiscount), frozen, 'total');
  return Object.freeze({
    currency: frozen,
    lines: Object.freeze(calculatedLines),
    subtotal: postedSubtotal,
    discount: postedDiscount,
    total,
  });
}

/** Stages and periods already own a rounded charge. Project one exact line without editable-rate bounds. */
export function invoiceForFrozenCharge(charge: Money): InvoiceCalculation {
  requireRecord(charge, 'charge');
  const currency = readFrozenCurrency(charge.currency);
  const total = postedAmount(
    charge.amount,
    currency,
    'positive',
    'charge.amount',
  );
  return Object.freeze({
    currency,
    lines: Object.freeze([
      Object.freeze({ quantity: '1', unitRate: total, total }),
    ]),
    subtotal: total,
    discount: postedAmount('0', currency),
    total,
  });
}
