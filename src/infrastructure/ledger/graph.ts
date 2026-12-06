import Dexie from 'dexie';
import { readFrozenCurrency, requireSameCurrency } from '../../domain/currency';
import { isLiveInvoice } from '../../domain/document-lifecycle';
import {
  calculateInvoice,
  invoiceForFrozenCharge,
  MAX_INVOICE_LINES,
} from '../../domain/invoice';
import { postedAmount } from '../../domain/money';
import { calculateStages } from '../../domain/staged-project';
import type {
  NumberedStageInvoice,
  Stage,
  StagedProject,
} from '../../domain/staged-project';
import type {
  InvoiceObligation,
  PeriodObligation,
} from '../../domain/settlement';
import { canonicalJson } from './core';
import { failure, storedDomain } from './database';
import type { LedgerDatabase } from './database';
import { checkPeriod, scheduleOf } from './recurrence';
import type { Row } from './schema';

export const obligationStores = [
  'projects',
  'recurring_plans',
  'billing_periods',
  'invoices',
  'documents',
  'payments',
  'payment_allocations',
] as const;

export function currencyOf(row: { currency: { code: string; scale: number } }) {
  return readFrozenCurrency(row.currency);
}

export function equal(left: unknown, right: unknown, subject: string) {
  if (canonicalJson(left) !== canonicalJson(right))
    failure('corrupt_record', subject);
}

export async function invoiceLines(
  db: LedgerDatabase,
  invoice: Row<'invoices'>,
  compare = true,
) {
  const stored = await db
    .rows('invoice_items')
    .where('[invoiceId+position]')
    .between([invoice.id, Dexie.minKey], [invoice.id, Dexie.maxKey], true, true)
    .limit(MAX_INVOICE_LINES + 1)
    .toArray();
  if (stored.length > MAX_INVOICE_LINES)
    failure('corrupt_record', 'too many invoice lines');
  const rows = stored.map((raw, position) => {
    const row = db.owned('invoice_items', raw, invoice.businessId);
    if (
      row.invoiceId !== invoice.id ||
      row.position !== position ||
      (row.total !== undefined) !== (invoice.state !== 'draft')
    ) {
      failure('corrupt_record', 'invoice lines');
    }
    return row;
  });
  const lines = rows.map(
    ({ description, quantity, unitRate, serviceId, total }) => ({
      description,
      quantity,
      unitRate,
      serviceId,
      total,
    }),
  );
  const isNative =
    invoice.origin.kind === 'standard' || invoice.origin.kind === 'ad_hoc';
  const calculation = storedDomain(() =>
    isNative
      ? calculateInvoice(currencyOf(invoice), lines, invoice.discountRule)
      : invoiceForFrozenCharge({
          currency: currencyOf(invoice),
          amount: invoice.total,
        }),
  );
  if (compare) {
    equal(
      [calculation.subtotal, calculation.discount, calculation.total],
      [invoice.subtotal, invoice.discount, invoice.total],
      'invoice calculation',
    );
    if (!isNative && invoice.discountRule.kind !== 'none')
      failure('corrupt_record', 'frozen invoice discount');
    if (!isNative && invoice.state === 'draft' && lines.length !== 0)
      failure('corrupt_record', 'generated draft lines');
    if (invoice.payload) {
      equal(invoice.payload.lines, lines, 'frozen invoice lines');
      equal(
        calculation.lines,
        lines.map(({ quantity, unitRate, total }) => ({
          quantity,
          unitRate,
          total,
        })),
        'line calculation',
      );
    }
  }
  return { rows, lines, calculation };
}

export async function invoiceDocument(
  db: LedgerDatabase,
  invoice: Row<'invoices'>,
) {
  if (!invoice.documentId || !invoice.payload || !invoice.dueDate)
    failure('invalid_state', 'invoice has no reservation');
  const document = await db.getOwned(
    'documents',
    invoice.documentId,
    invoice.businessId,
  );
  const payload = invoice.payload;
  if (
    document.kind !== 'invoice' ||
    document.ownerId !== invoice.id ||
    document.state !== invoice.state ||
    document.identifier !== payload.identifier ||
    payload.dueDate !== invoice.dueDate ||
    payload.issueDate !== invoice.issueDate ||
    payload.customer.id !== invoice.customerId ||
    payload.issuer.id !== invoice.businessId ||
    payload.version !== document.payloadVersion ||
    payload.renderer !== document.renderer ||
    Number(payload.issueDate.slice(0, 4)) !== document.year
  ) {
    failure('corrupt_record', 'invoice document relationship');
  }
  equal(
    [payload.currency, payload.subtotal, payload.discount, payload.total],
    [invoice.currency, invoice.subtotal, invoice.discount, invoice.total],
    'invoice payload amounts',
  );
  const kind = invoice.origin.kind;
  if (kind === 'recurring') {
    if (
      !payload.period ||
      payload.period.id !== invoice.periodId ||
      payload.period.planId !== invoice.origin.planId ||
      payload.period.index !== invoice.origin.periodIndex ||
      payload.period.amount !== invoice.total ||
      payload.period.dueDate !== invoice.dueDate ||
      payload.stage ||
      payload.applied === undefined ||
      payload.stillDue === undefined
    ) {
      failure('corrupt_record', 'recurring invoice payload');
    }
    const zero = postedAmount('0', currencyOf(invoice));
    if (!(
      (payload.applied === zero && payload.stillDue === invoice.total) ||
      (payload.applied === invoice.total && payload.stillDue === zero)
    ))
      failure('corrupt_record', 'period applied amount');
  } else if (kind === 'deposit' || kind === 'final') {
    if (
      !payload.stage ||
      payload.stage.stage !== kind ||
      payload.stage.projectId !== invoice.projectId ||
      payload.period ||
      payload.stage[kind] !== invoice.total ||
      (kind === 'final' &&
        (!payload.stage.depositInvoiceId || !payload.stage.depositIdentifier))
    ) {
      failure('corrupt_record', 'stage invoice payload');
    }
  } else if (payload.stage || payload.period)
    failure('corrupt_record', 'ordinary invoice payload');
  return document;
}

export async function receiptDocument(
  db: LedgerDatabase,
  receipt: Row<'receipts'>,
  payment: Row<'payments'>,
) {
  const document = await db.getOwned(
    'documents',
    receipt.documentId,
    receipt.businessId,
  );
  const { renderer, identifier, receiptDate, ...inputs } = receipt.payload;
  if (
    document.ownerId !== receipt.id ||
    document.kind !== 'receipt' ||
    document.state !== receipt.state ||
    document.identifier !== identifier ||
    document.payloadVersion !== receipt.payload.version ||
    document.renderer !== renderer ||
    receiptDate !== receipt.receiptDate ||
    document.year !== Number(receiptDate.slice(0, 4)) ||
    receipt.paymentId !== payment.id ||
    receipt.customerId !== payment.customerId ||
    document.issuedAt !== receipt.issuedAt ||
    document.voidAt !== receipt.voidAt
  ) {
    failure('corrupt_record', 'receipt document relationship');
  }
  equal(receipt.currency, payment.currency, 'receipt currency');
  equal(inputs, payment.receiptInputs, 'receipt confirmation inputs');
  return document;
}

export async function liveAllocation(
  db: LedgerDatabase,
  row: Row<'invoices'> | Row<'billing_periods'>,
  kind: 'invoice' | 'period',
) {
  const raw = await db
    .rows('payment_allocations')
    .where('liveKey')
    .equals(`${kind}:${row.id}`)
    .first();
  if (!raw && !row.activeAllocationId) return undefined;
  if (!raw || raw.id !== row.activeAllocationId)
    failure('corrupt_record', 'live allocation pointer');
  const allocation = db.owned('payment_allocations', raw, row.businessId);
  const payment = await db.getOwned(
    'payments',
    allocation.paymentId,
    row.businessId,
  );
  const reversed = await db
    .rows('payments')
    .where('reversesPaymentId')
    .equals(payment.id)
    .first();
  const reversedAllocation = await db
    .rows('payment_allocations')
    .where('reversedAllocationId')
    .equals(allocation.id)
    .first();
  if (
    reversed ||
    reversedAllocation ||
    payment.kind !== 'allocated' ||
    payment.customerId !== row.customerId ||
    allocation.targetKind !== kind ||
    allocation.targetId !== row.id ||
    allocation.amount !== ('total' in row ? row.total : row.amount)
  ) {
    failure('corrupt_record', 'live allocation relationship');
  }
  equal(allocation.currency, row.currency, 'allocation currency');
  equal(payment.currency, row.currency, 'payment currency');
  const snapshot = payment.receiptInputs?.allocations.find(
    (entry) => entry.id === allocation.id,
  );
  if (
    !snapshot ||
    snapshot.targetId !== row.id ||
    snapshot.targetKind !== kind ||
    snapshot.amount !== allocation.amount
  ) {
    failure('corrupt_record', 'live allocation snapshot');
  }
  return allocation;
}

export async function projectContext(
  db: LedgerDatabase,
  project: Row<'projects'>,
): Promise<StagedProject> {
  const currency = currencyOf(project.terms);
  const terms = storedDomain(() =>
    calculateStages(
      currency,
      project.terms.agreedTotal,
      project.terms.depositPercent,
    ),
  );
  equal(terms, project.terms, 'project terms');
  const [deposit, final] = await Promise.all([
    stageInvoice('deposit'),
    stageInvoice('final'),
  ]);
  if (final && !(deposit?.state === 'issued' && deposit.settlement))
    failure('corrupt_record', 'dependent final');
  return {
    projectId: project.id,
    businessId: project.businessId,
    customerId: project.customerId,
    state: project.state,
    terms,
    depositInvoices: deposit ? [deposit] : [],
    finalInvoices: final ? [final] : [],
  };

  async function stageInvoice(
    stage: Stage,
  ): Promise<NumberedStageInvoice | undefined> {
    const raw = await db
      .rows('invoices')
      .where('liveKey')
      .equals(`stage:${project.id}:${stage}`)
      .first();
    const pointer =
      stage === 'deposit' ? project.depositInvoiceId : project.finalInvoiceId;
    if (!raw && !pointer) return;
    if (!raw || raw.id !== pointer)
      failure('corrupt_record', 'stage live invoice pointer');
    const invoice = db.owned('invoices', raw, project.businessId);
    if (
      invoice.projectId !== project.id ||
      invoice.stage !== stage ||
      !isLiveInvoice(invoice.state) ||
      invoice.state === 'draft' ||
      invoice.customerId !== project.customerId ||
      invoice.total !== terms[stage]
    ) {
      failure('corrupt_record', 'stage invoice relationship');
    }
    storedDomain(() => requireSameCurrency(currency, currencyOf(invoice)));
    const document = await invoiceDocument(db, invoice);
    const allocation = await liveAllocation(db, invoice, 'invoice');
    return {
      invoiceId: invoice.id,
      identifier: document.identifier!,
      state: invoice.state,
      settlement: allocation && {
        allocationId: allocation.id,
        amount: allocation.amount,
      },
    };
  }
}

export async function periodObligation(
  db: LedgerDatabase,
  period: Row<'billing_periods'>,
): Promise<PeriodObligation> {
  const plan = await db.getOwned(
    'recurring_plans',
    period.planId,
    period.businessId,
  );
  checkPeriod(period, plan, scheduleOf(plan));
  const raw = await db
    .rows('invoices')
    .where('liveKey')
    .equals(`period:${period.id}`)
    .first();
  if (raw?.id !== period.invoiceId)
    failure('corrupt_record', 'live period invoice pointer');
  let invoice: PeriodObligation['invoice'];
  if (raw) {
    const row = db.owned('invoices', raw, period.businessId);
    if (
      row.origin.kind !== 'recurring' ||
      row.origin.planId !== plan.id ||
      row.origin.periodIndex !== period.index ||
      row.periodId !== period.id ||
      row.customerId !== period.customerId ||
      (row.state !== 'issued' && row.state !== 'pending_pdf') ||
      row.total !== period.amount ||
      row.dueDate !== period.dueDate
    ) {
      failure('corrupt_record', 'period invoice relationship');
    }
    await invoiceDocument(db, row);
    equal(row.currency, period.currency, 'period invoice currency');
    invoice = { id: row.id, state: row.state };
  }
  await liveAllocation(db, period, 'period');
  return {
    id: period.id,
    businessId: period.businessId,
    customerId: period.customerId,
    currency: currencyOf(period),
    kind: 'period',
    amount: period.amount,
    dueDate: period.dueDate,
    activeAllocationId: period.activeAllocationId,
    state: period.state,
    planId: period.planId,
    start: period.start,
    invoice,
  };
}

export async function invoiceObligation(
  db: LedgerDatabase,
  invoice: Row<'invoices'>,
): Promise<InvoiceObligation> {
  if (invoice.origin.kind === 'recurring')
    failure('invalid_state', 'settle the period');
  if (invoice.state === 'draft') failure('invalid_state', 'unissued invoice');
  await invoiceDocument(db, invoice);
  await invoiceLines(db, invoice);
  await liveAllocation(db, invoice, 'invoice');
  const origin = invoice.origin.kind;
  const common = {
    id: invoice.id,
    businessId: invoice.businessId,
    customerId: invoice.customerId,
    currency: currencyOf(invoice),
    kind: 'invoice' as const,
    state: invoice.state,
    amount: invoice.total,
    dueDate: invoice.dueDate!,
    activeAllocationId: invoice.activeAllocationId,
  };
  if (origin === 'deposit' || origin === 'final') {
    const project = await db.getOwned(
      'projects',
      invoice.projectId!,
      invoice.businessId,
    );
    const stages = await projectContext(db, project);
    if (
      isLiveInvoice(invoice.state) &&
      !(
        origin === 'deposit' ? stages.depositInvoices : stages.finalInvoices
      ).some((stage) => stage.invoiceId === invoice.id)
    ) {
      failure('corrupt_record', 'live stage is missing');
    }
    return { ...common, origin, projectId: project.id };
  }
  return { ...common, origin };
}
