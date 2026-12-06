import { civilDate, paymentReceivedDate } from './civil-date';
import type { CivilDate } from './civil-date';
import { readFrozenCurrency, requireSameCurrency } from './currency';
import type { Currency } from './currency';
import {
  isLiveInvoice,
  linkedReceiptState,
  requireInvoiceState,
} from './document-lifecycle';
import type {
  InvoiceState,
  NumberedInvoiceState,
  ReceiptDocument,
} from './document-lifecycle';
import { fail, requireRecord, requireText } from './errors';
import { invoiceForFrozenCharge } from './invoice';
import { aggregateMoney, negatePosted, postedAmount } from './money';
import { MAX_RECURRING_PERIODS } from './recurring';
import { assertDepositReversible } from './staged-project';
import type { StagedProject } from './staged-project';

interface LedgerScope {
  readonly businessId: string;
  readonly customerId: string;
  readonly currency: Currency;
}

interface ObligationAmount extends LedgerScope {
  readonly id: string;
  readonly amount: string;
  readonly dueDate: string;
  readonly activeAllocationId?: string;
}

export type InvoiceObligation = ObligationAmount &
  Readonly<{
    kind: 'invoice';
    state: InvoiceState;
  }> &
  (
    | Readonly<{ origin: 'standard' | 'ad_hoc' }>
    | Readonly<{ origin: 'deposit' | 'final'; projectId: string }>
  );

export interface PeriodObligation extends ObligationAmount {
  readonly kind: 'period';
  readonly state: 'open' | 'cancelled';
  readonly planId: string;
  readonly start: string;
  readonly invoice?: Readonly<{ id: string; state: NumberedInvoiceState }>;
}

export type Obligation = InvoiceObligation | PeriodObligation;

interface Allocation {
  readonly targetKind: Obligation['kind'];
  readonly targetId: string;
  readonly amount: string;
}

interface AllocationSelection extends Allocation {
  readonly target: Obligation;
}

interface PaymentDetails extends LedgerScope {
  readonly amount: string;
  readonly receivedDate: string;
}

export type PaymentRequest = PaymentDetails &
  Readonly<{ confirmed: true }> &
  (
    | Readonly<{ kind: 'standalone'; purpose: string; selections?: never }>
    | Readonly<{
        kind: 'allocated';
        selections: readonly AllocationSelection[];
      }>
  );

interface ValidatedDetails extends PaymentDetails {
  readonly receivedDate: CivilDate;
}

export type ValidatedPayment = ValidatedDetails &
  (
    | Readonly<{
        kind: 'standalone';
        purpose: string;
        allocations: readonly [];
      }>
    | Readonly<{ kind: 'allocated'; allocations: readonly Allocation[] }>
  );

interface StoredAllocation extends Allocation {
  readonly id: string;
}

export type ConfirmedPayment = PaymentDetails &
  Readonly<{
    id: string;
    state: 'confirmed';
    reversalId?: string;
  }> &
  (
    | Readonly<{
        kind: 'standalone';
        purpose: string;
        allocations: readonly [];
      }>
    | Readonly<{ kind: 'allocated'; allocations: readonly StoredAllocation[] }>
  );

function paymentDetails(
  payment: PaymentDetails,
): Omit<PaymentDetails, 'receivedDate'> {
  const currency = readFrozenCurrency(payment.currency);
  return {
    businessId: requireText(payment.businessId, 'businessId'),
    customerId: requireText(payment.customerId, 'customerId'),
    currency,
    amount: postedAmount(
      payment.amount,
      currency,
      'positive',
      'payment.amount',
    ),
  };
}

function periodInvoiceState(
  period: PeriodObligation,
): NumberedInvoiceState | undefined {
  if (period.invoice === undefined) return undefined;
  requireRecord(period.invoice, 'period.invoice');
  requireText(period.invoice.id, 'period.invoice.id');
  const state = requireInvoiceState(period.invoice.state);
  if (state === 'draft') {
    fail(
      'invalid_transition',
      'period.invoice.state',
      'Expected a numbered associated invoice.',
    );
  }
  return state;
}

function requirePeriodState(period: PeriodObligation): void {
  if (
    period.kind !== 'period' ||
    (period.state !== 'open' && period.state !== 'cancelled')
  ) {
    fail(
      'ineligible_obligation',
      'period.state',
      'Expected an open or cancelled billing period.',
    );
  }
}

function requireInvoiceOrigin(invoice: InvoiceObligation): void {
  switch (invoice.origin) {
    case 'standard':
    case 'ad_hoc':
      return;
    case 'deposit':
    case 'final':
      requireText(invoice.projectId, 'projectId');
      return;
    default:
      fail(
        'ineligible_obligation',
        'invoice.origin',
        'Expected an ordinary or staged invoice obligation.',
      );
  }
}

function requireOpenPeriod(period: PeriodObligation): void {
  requirePeriodState(period);
  if (period.state !== 'open') {
    fail(
      'ineligible_obligation',
      'period.state',
      'The billing period must be open.',
    );
  }
}

function requireNoPendingInvoice(state: InvoiceState | undefined): void {
  if (state === 'pending_pdf') {
    fail(
      'pending_invoice',
      'invoice.state',
      'Finalise or void the pending invoice before changing this obligation.',
    );
  }
}

function checkAllocationTarget(
  scope: LedgerScope,
  selection: AllocationSelection,
  activeAllocationId: string | undefined,
): Allocation {
  const { target, targetKind, targetId } = selection;
  requireRecord(target, 'target');
  requireText(targetId, 'targetId');
  if (
    target.id !== targetId ||
    target.kind !== targetKind ||
    target.businessId !== scope.businessId ||
    target.customerId !== scope.customerId
  ) {
    fail(
      'allocation_mismatch',
      'target',
      'Allocation must match the target identity, business and customer.',
    );
  }
  requireSameCurrency(scope.currency, target.currency);
  switch (target.kind) {
    case 'invoice':
      requireInvoiceOrigin(target);
      requireNoPendingInvoice(requireInvoiceState(target.state));
      if (target.state !== 'issued') {
        fail(
          'ineligible_obligation',
          'invoice.state',
          'Only an issued invoice can have a payment allocation.',
        );
      }
      break;
    case 'period':
      requireOpenPeriod(target);
      requireNoPendingInvoice(periodInvoiceState(target));
      requireText(target.planId, 'planId');
      break;
    default:
      fail(
        'ineligible_obligation',
        'target.kind',
        'Expected an invoice or billing period obligation.',
      );
  }
  if (target.activeAllocationId !== activeAllocationId) {
    fail(
      'settlement_conflict',
      'activeAllocationId',
      'The target does not have the required settlement state.',
    );
  }
  const owed = postedAmount(
    target.amount,
    scope.currency,
    'nonnegative',
    'target.amount',
  );
  const amount = postedAmount(
    selection.amount,
    scope.currency,
    'positive',
    'allocation.amount',
  );
  if (amount !== owed) {
    fail(
      'allocation_mismatch',
      'allocation.amount',
      'Allocation must equal the entire positive obligation.',
    );
  }
  return Object.freeze({ targetKind, targetId, amount });
}

function checkAllocations(
  details: Omit<PaymentDetails, 'receivedDate'>,
  selections: readonly AllocationSelection[],
  originalIds?: readonly string[],
): readonly Allocation[] {
  if (
    !Array.isArray(selections) ||
    selections.length === 0 ||
    selections.length > MAX_RECURRING_PERIODS
  ) {
    fail(
      'allocation_mismatch',
      'allocations',
      'Select at least one obligation within the calendar limit.',
    );
  }
  const seen = new Set<string>();
  const allocations: Allocation[] = [];
  let planId: string | undefined;
  for (const [index, selection] of selections.entries()) {
    requireRecord(selection, 'allocation');
    const allocation = checkAllocationTarget(
      details,
      selection,
      originalIds?.[index],
    );
    if (seen.has(allocation.targetId)) {
      fail(
        'allocation_mismatch',
        'targetId',
        'Each target can be selected only once.',
      );
    }
    seen.add(allocation.targetId);
    if (selection.target.kind === 'invoice') {
      if (selections.length !== 1) {
        fail(
          'allocation_mismatch',
          'allocations',
          'An invoice payment requires exactly one invoice target.',
        );
      }
    } else {
      planId ??= selection.target.planId;
      if (planId !== selection.target.planId) {
        fail(
          'allocation_mismatch',
          'planId',
          'Recurring allocations must share one plan.',
        );
      }
    }
    allocations.push(allocation);
  }
  const total = aggregateMoney(
    details.currency,
    allocations.map(({ amount }) => ({ currency: details.currency, amount })),
  );
  if (total.amount !== details.amount) {
    fail(
      'allocation_mismatch',
      'payment.amount',
      'Payment must equal the sum of the selected allocations.',
    );
  }
  return Object.freeze(allocations);
}

export function validatePayment(
  request: PaymentRequest,
  businessToday: string,
): ValidatedPayment {
  requireRecord(request, 'payment');
  if (request.confirmed !== true) {
    fail(
      'invalid_payment',
      'confirmed',
      'A manual payment requires explicit confirmation.',
    );
  }
  const details = {
    ...paymentDetails(request),
    receivedDate: paymentReceivedDate(request.receivedDate, businessToday),
  };
  switch (request.kind) {
    case 'allocated':
      return Object.freeze({
        ...details,
        kind: 'allocated',
        allocations: checkAllocations(details, request.selections),
      });
    case 'standalone':
      if (request.selections !== undefined) {
        fail(
          'allocation_mismatch',
          'allocations',
          'A standalone payment cannot have allocations.',
        );
      }
      return Object.freeze({
        ...details,
        kind: 'standalone',
        purpose: requireText(request.purpose, 'purpose').trim(),
        allocations: Object.freeze([] as const),
      });
    default:
      fail(
        'invalid_payment',
        'kind',
        'Expected an allocated or standalone payment.',
      );
  }
}

export function reversePayment(
  original: ConfirmedPayment,
  targets: readonly Obligation[],
  options: Readonly<{
    reason: string;
    effectiveDate: string;
    businessToday: string;
    receipt?: ReceiptDocument;
    depositProject?: StagedProject;
  }>,
) {
  requireRecord(original, 'payment');
  requireRecord(options, 'reversal');
  const paymentId = requireText(original.id, 'paymentId');
  if (original.state !== 'confirmed' || original.reversalId !== undefined) {
    fail(
      'invalid_payment',
      'payment',
      'Only a confirmed original without a reversal can be reversed.',
    );
  }
  if (
    !Array.isArray(original.allocations) ||
    !Array.isArray(targets) ||
    original.allocations.length !== targets.length ||
    targets.length > MAX_RECURRING_PERIODS
  ) {
    fail(
      'allocation_mismatch',
      'allocations',
      'Supply all original allocation targets for reversal.',
    );
  }
  const details = paymentDetails(original);
  const receivedDate = civilDate(original.receivedDate, 'receivedDate');
  const effectiveDate = civilDate(options.effectiveDate, 'effectiveDate');
  const businessToday = civilDate(options.businessToday, 'businessToday');
  if (effectiveDate < receivedDate || effectiveDate > businessToday) {
    fail(
      'date_order',
      'effectiveDate',
      'Reversal effective date must be between the original payment received date and business today, inclusive.',
    );
  }
  const receiptState =
    options.receipt === undefined
      ? undefined
      : linkedReceiptState(paymentId, options.receipt);
  const reason = requireText(options.reason, 'reason').trim();
  let allocations: readonly Readonly<
    Allocation & { reversedAllocationId: string }
  >[] = Object.freeze([]);
  if (original.kind === 'allocated') {
    const selections: AllocationSelection[] = [];
    const allocationIds: string[] = [];
    const seenIds = new Set<string>();
    const targetsById = new Map<string, Obligation>();
    for (const target of targets as readonly Obligation[]) {
      requireRecord(target, 'target');
      targetsById.set(target.id, target);
    }
    for (const allocation of original.allocations as readonly StoredAllocation[]) {
      requireRecord(allocation, 'allocation');
      const id = requireText(allocation.id, 'allocation.id');
      const target = targetsById.get(allocation.targetId);
      if (!target || seenIds.has(id)) {
        fail(
          'allocation_mismatch',
          'allocations',
          'Expected distinct original allocations with matching live targets.',
        );
      }
      seenIds.add(id);
      allocationIds.push(id);
      selections.push({ ...allocation, target });
    }
    const checked = checkAllocations(details, selections, allocationIds);
    const firstTarget = selections[0]!.target;
    if (firstTarget.kind === 'invoice' && firstTarget.origin === 'deposit') {
      const project = options.depositProject;
      if (project !== undefined) requireRecord(project, 'project');
      if (
        project === undefined ||
        project.businessId !== details.businessId ||
        project.customerId !== details.customerId
      ) {
        fail(
          'invalid_stage',
          'project',
          'Supply the deposit project in the payment business and customer scope.',
        );
      }
      requireRecord(project.terms, 'project.terms');
      requireSameCurrency(details.currency, project.terms.currency);
      assertDepositReversible(
        project,
        firstTarget.projectId,
        firstTarget.id,
        allocationIds[0]!,
      );
    }
    allocations = Object.freeze(
      checked.map((allocation, index) =>
        Object.freeze({
          ...allocation,
          amount: negatePosted(allocation.amount, details.currency),
          reversedAllocationId: allocationIds[index]!,
        }),
      ),
    );
  } else if (
    original.kind !== 'standalone' ||
    original.allocations.length !== 0
  ) {
    fail(
      'invalid_payment',
      'kind',
      'Expected an original allocated or standalone payment.',
    );
  } else {
    requireText(original.purpose, 'purpose');
  }
  return Object.freeze({
    ...details,
    kind: 'reversal' as const,
    reversesPaymentId: paymentId,
    effectiveDate,
    reason,
    amount: negatePosted(details.amount, details.currency),
    allocations,
    voidPendingReceipt: receiptState === 'pending_pdf',
  });
}

export function assertPeriodCancellation(
  period: PeriodObligation,
  reason: string,
): void {
  requireRecord(period, 'period');
  requireOpenPeriod(period);
  const invoiceState = periodInvoiceState(period);
  requireNoPendingInvoice(invoiceState);
  if (invoiceState === 'issued') {
    fail(
      'document_conflict',
      'period.invoice',
      'Resolve the live invoice before cancelling its period.',
    );
  }
  if (period.activeAllocationId !== undefined) {
    fail(
      'settlement_conflict',
      'period.activeAllocationId',
      'Reverse the settlement before cancelling its period.',
    );
  }
  requireText(reason, 'reason');
}

export function recurringInvoiceCharge(period: PeriodObligation) {
  requireRecord(period, 'period');
  requireOpenPeriod(period);
  const invoiceState = periodInvoiceState(period);
  if (invoiceState !== undefined && isLiveInvoice(invoiceState)) {
    fail(
      'document_conflict',
      'period.invoice',
      'The billing period already has a live invoice.',
    );
  }
  const calculation = invoiceForFrozenCharge(period);
  const zero = calculation.discount;
  const settled = period.activeAllocationId !== undefined;
  if (settled) requireText(period.activeAllocationId, 'activeAllocationId');
  return Object.freeze({
    periodId: requireText(period.id, 'periodId'),
    dueDate: civilDate(period.dueDate, 'dueDate'),
    calculation,
    applied: settled ? calculation.total : zero,
    stillDue: settled ? zero : calculation.total,
  });
}

/** Current balances start with obligations. An optional period invoice is never a second input. */
export function currentObligationBalance(
  obligation: Obligation,
  balanceDate: string,
) {
  requireRecord(obligation, 'obligation');
  const asOf = civilDate(balanceDate, 'balanceDate');
  const due = civilDate(obligation.dueDate, 'dueDate');
  const currency = readFrozenCurrency(obligation.currency);
  const amount = postedAmount(
    obligation.amount,
    currency,
    obligation.kind === 'period' ? 'positive' : 'nonnegative',
  );
  const zero = postedAmount('0', currency);
  let eligible: boolean;
  switch (obligation.kind) {
    case 'invoice':
      requireInvoiceOrigin(obligation);
      eligible = requireInvoiceState(obligation.state) === 'issued';
      break;
    case 'period': {
      requirePeriodState(obligation);
      const start = civilDate(obligation.start, 'period.start');
      eligible = obligation.state === 'open' && start <= asOf;
      break;
    }
    default:
      fail(
        'ineligible_obligation',
        'obligation.kind',
        'Expected an invoice or period obligation.',
      );
  }
  if (obligation.activeAllocationId !== undefined)
    requireText(obligation.activeAllocationId, 'activeAllocationId');
  const outstanding =
    eligible && obligation.activeAllocationId === undefined ? amount : zero;
  return Object.freeze({
    currency,
    outstanding,
    overdue: due < asOf ? outstanding : zero,
  });
}
