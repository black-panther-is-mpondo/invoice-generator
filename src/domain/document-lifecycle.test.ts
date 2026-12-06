import { describe, expect, it } from 'vitest';
import {
  assertInvoiceTransition,
  assertReceiptTransition,
} from './document-lifecycle';
import type {
  InvoiceState,
  ReceiptDocument,
  ReceiptState,
} from './document-lifecycle';

describe('invoice document transitions', () => {
  it('allows exactly the documented lifecycle edges', () => {
    const states = [
      'draft',
      'pending_pdf',
      'issued',
      'cancelled',
      'void',
    ] as const;
    const allowed = [
      'draft:pending_pdf',
      'pending_pdf:issued',
      'pending_pdf:void',
      'issued:cancelled',
    ];
    for (const from of states) {
      for (const to of states) {
        const transition = () =>
          assertInvoiceTransition(from, to, {
            obligationKind: 'invoice',
            reason: 'Example correction',
          });
        if (allowed.includes(`${from}:${to}`))
          expect(transition, `${from} to ${to}`).not.toThrow();
        else
          expect(transition, `${from} to ${to}`).toThrow(
            expect.objectContaining({ code: 'invalid_transition' }),
          );
      }
    }
  });

  it('rejects issued ordinary or stage cancellation during settlement but permits optional invoice cancellation', () => {
    expect(() =>
      assertInvoiceTransition('issued', 'cancelled', {
        obligationKind: 'invoice',
        activeAllocationId: 'allocation-a',
        reason: 'Example correction',
      }),
    ).toThrow(expect.objectContaining({ code: 'settlement_conflict' }));
    expect(() =>
      assertInvoiceTransition('issued', 'cancelled', {
        obligationKind: 'period',
        activeAllocationId: 'allocation-a',
        reason: 'Example correction',
      }),
    ).not.toThrow();
    expect(() =>
      assertInvoiceTransition('pending_pdf', 'void', {
        obligationKind: 'period',
        activeAllocationId: 'allocation-a',
      }),
    ).not.toThrow();
    expect(() =>
      assertInvoiceTransition('draft', 'pending_pdf', {
        obligationKind: 'unknown',
      } as never),
    ).toThrow(expect.objectContaining({ code: 'invalid_input' }));
    expect(() =>
      assertInvoiceTransition('invalid' as InvoiceState, 'pending_pdf', {
        obligationKind: 'invoice',
      }),
    ).toThrow(expect.objectContaining({ code: 'invalid_transition' }));
    expect(() =>
      assertInvoiceTransition('issued', 'cancelled', {
        obligationKind: 'invoice',
      }),
    ).toThrow(expect.objectContaining({ field: 'reason' }));
  });
});

describe('receipt document transitions', () => {
  const confirmed = { paymentId: 'payment-a', state: 'confirmed' } as const;
  const reversed = { ...confirmed, state: 'reversed' } as const;
  const pending = {
    paymentId: confirmed.paymentId,
    state: 'pending_pdf',
  } as const;
  const issued = { ...pending, state: 'issued' } as const;
  const voided = { ...pending, state: 'void' } as const;

  it('reserves and publishes after confirmed payment or voids on reversal', () => {
    expect(() =>
      assertReceiptTransition(confirmed, undefined, 'pending_pdf'),
    ).not.toThrow();
    expect(() =>
      assertReceiptTransition(confirmed, pending, 'issued'),
    ).not.toThrow();
    expect(() =>
      assertReceiptTransition(reversed, pending, 'void'),
    ).not.toThrow();
  });

  it.each([pending, issued, voided])(
    'does not create a second receipt over $state',
    (current) => {
      expect(() =>
        assertReceiptTransition(confirmed, current, 'pending_pdf'),
      ).toThrow(expect.objectContaining({ code: 'document_conflict' }));
    },
  );

  it.each([
    [reversed, undefined, 'pending_pdf'],
    [confirmed, undefined, 'issued'],
    [confirmed, pending, 'void'],
    [reversed, pending, 'issued'],
    [confirmed, voided, 'issued'],
    [reversed, issued, 'void'],
  ] as const)(
    'forbids illegal receipt transition %j %j %s',
    (payment, current, next) => {
      expect(() => assertReceiptTransition(payment, current, next)).toThrow(
        expect.objectContaining({ code: 'invalid_transition' }),
      );
    },
  );

  it('rejects an invoice alone, foreign receipt and malformed receipt state', () => {
    expect(() =>
      assertReceiptTransition(
        { invoiceId: 'invoice-a' } as never,
        undefined,
        'pending_pdf',
      ),
    ).toThrow(expect.objectContaining({ field: 'paymentId' }));
    expect(() =>
      assertReceiptTransition(
        confirmed,
        { ...pending, paymentId: 'unrelated' },
        'issued',
      ),
    ).toThrow(expect.objectContaining({ code: 'invalid_payment' }));
    expect(() =>
      assertReceiptTransition(
        confirmed,
        { ...pending, state: 'cancelled' as ReceiptState } as ReceiptDocument,
        'issued',
      ),
    ).toThrow(expect.objectContaining({ field: 'receipt.state' }));
  });
});
