import { fail, requireRecord, requireText } from './errors';

export type InvoiceState =
  'draft' | 'pending_pdf' | 'issued' | 'cancelled' | 'void';
export type NumberedInvoiceState = Exclude<InvoiceState, 'draft'>;
export type ReceiptState = 'pending_pdf' | 'issued' | 'void';

export function requireInvoiceState(state: unknown): InvoiceState {
  if (
    state !== 'draft' &&
    state !== 'pending_pdf' &&
    state !== 'issued' &&
    state !== 'cancelled' &&
    state !== 'void'
  ) {
    fail('invalid_transition', 'invoice.state', 'Unknown invoice state.');
  }
  return state;
}

export function isLiveInvoice(state: InvoiceState): boolean {
  const checked = requireInvoiceState(state);
  return checked === 'pending_pdf' || checked === 'issued';
}

export function assertInvoiceTransition(
  current: InvoiceState,
  next: InvoiceState,
  context: Readonly<{
    obligationKind: 'invoice' | 'period';
    activeAllocationId?: string;
    reason?: string;
  }>,
): void {
  requireRecord(context, 'invoice');
  if (
    context.obligationKind !== 'invoice' &&
    context.obligationKind !== 'period'
  ) {
    fail(
      'invalid_input',
      'invoice.obligationKind',
      'Expected invoice or period obligation.',
    );
  }
  if (!(
    (current === 'draft' && next === 'pending_pdf') ||
    (current === 'pending_pdf' && (next === 'issued' || next === 'void')) ||
    (current === 'issued' && next === 'cancelled')
  )) {
    fail(
      'invalid_transition',
      'invoice.state',
      'Invoice transition is unavailable from its current state.',
    );
  }
  if (next === 'cancelled') requireText(context.reason, 'reason');
  if (context.activeAllocationId !== undefined) {
    requireText(context.activeAllocationId, 'activeAllocationId');
    if (context.obligationKind === 'invoice') {
      fail(
        'settlement_conflict',
        'invoice.activeAllocationId',
        'An invoice with an active settlement cannot change its document state.',
      );
    }
  }
}

export interface ReceiptPaymentState {
  readonly paymentId: string;
  readonly state: 'confirmed' | 'reversed';
}

export interface ReceiptDocument {
  readonly paymentId: string;
  readonly state: ReceiptState;
}

export function linkedReceiptState(
  paymentId: string,
  receipt: ReceiptDocument,
): ReceiptState {
  requireRecord(receipt, 'receipt');
  if (receipt.paymentId !== paymentId) {
    fail(
      'invalid_payment',
      'receipt.paymentId',
      'Receipt must belong to the supplied payment.',
    );
  }
  if (
    receipt.state !== 'pending_pdf' &&
    receipt.state !== 'issued' &&
    receipt.state !== 'void'
  ) {
    fail('invalid_transition', 'receipt.state', 'Unknown receipt state.');
  }
  return receipt.state;
}

/** Reserve once, publish a live reservation, or void the reservation during reversal. */
export function assertReceiptTransition(
  payment: ReceiptPaymentState,
  current: ReceiptDocument | undefined,
  next: ReceiptState,
): void {
  requireRecord(payment, 'payment');
  const id = requireText(payment.paymentId, 'paymentId');
  const before =
    current === undefined ? undefined : linkedReceiptState(id, current);
  if (before !== undefined && next === 'pending_pdf') {
    fail(
      'document_conflict',
      'receipt',
      'Use the existing receipt reservation or original.',
    );
  }
  if (
    (payment.state === 'confirmed' &&
      ((before === undefined && next === 'pending_pdf') ||
        (before === 'pending_pdf' && next === 'issued'))) ||
    (payment.state === 'reversed' &&
      before === 'pending_pdf' &&
      next === 'void')
  ) {
    return;
  }
  fail(
    'invalid_transition',
    'receipt.state',
    'Receipt transition requires a live confirmed payment or its reversal.',
  );
}
