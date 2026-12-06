import { z } from 'zod';
import type {
  FrozenPeriod,
  FrozenStage,
  LedgerPort,
} from '../../application/ledger';
import { invoiceDueDate } from '../../domain/civil-date';
import { requireSameCurrency } from '../../domain/currency';
import {
  documentIdentity,
  documentNamespace,
  FIRST_SEQUENCE,
  nextSequence,
  sequenceAtFloor,
  validateSequence,
} from '../../domain/document-identity';
import {
  assertInvoiceTransition,
  assertReceiptTransition,
} from '../../domain/document-lifecycle';
import { aggregateMoney } from '../../domain/money';
import {
  assertPeriodCancellation,
  recurringInvoiceCharge,
} from '../../domain/settlement';
import { stageInvoiceReservation } from '../../domain/staged-project';
import { preparePdf } from './assets';
import {
  checkRevision,
  commandSchema,
  created,
  edited,
  expected,
  sha256,
  target,
} from './core';
import type { Mutation, Operations } from './core';
import { decode, failure, storedDomain } from './database';
import type { LedgerDatabase } from './database';
import {
  currencyOf,
  equal,
  invoiceDocument,
  invoiceLines,
  liveAllocation,
  obligationStores,
  periodObligation,
  projectContext,
  receiptDocument,
} from './graph';
import { parties } from './profiles';
import { periodDetails, resolvePeriod } from './recurrence';
import { date, hash, id, numberedKind, positive, text, year } from './schema';
import type { Row } from './schema';

export const invoiceStores = [
  ...obligationStores,
  'invoice_items',
  'customers',
  'services',
  'document_sequences',
  'document_blobs',
] as const;
export const receiptStores = [
  ...obligationStores,
  'receipts',
  'invoice_items',
  'document_sequences',
  'customers',
  'document_blobs',
] as const;

type IdentityContext = Parameters<typeof documentIdentity>[1];
const renderProfile = 'a4-monochrome-v1' as const;
const documentCommand = commandSchema.extend({ ...target, ...expected });
const correction = documentCommand.extend({
  reason: text,
  effectiveDate: date,
});
const pdfRequest = documentCommand.extend({
  blob: z.instanceof(Blob),
  sha256: hash.optional(),
  payloadVersion: z.literal(1),
});

export async function findReceipt(
  db: LedgerDatabase,
  payment: Row<'payments'>,
) {
  const raw = await db
    .rows('receipts')
    .where('paymentId')
    .equals(payment.id)
    .first();
  if (!raw) return undefined;
  const receipt = db.owned('receipts', raw, payment.businessId);
  const document = await receiptDocument(db, receipt, payment);
  return { receipt, document };
}

export async function findReversal(
  db: LedgerDatabase,
  payment: Row<'payments'>,
) {
  const raw = await db
    .rows('payments')
    .where('reversesPaymentId')
    .equals(payment.id)
    .first();
  if (!raw) return undefined;
  const reversal = db.owned('payments', raw, payment.businessId);
  if (
    reversal.kind !== 'reversal' ||
    reversal.customerId !== payment.customerId ||
    reversal.amount !== `-${payment.amount}` ||
    reversal.effectiveDate < payment.effectiveDate
  ) {
    failure('corrupt_record', 'payment reversal');
  }
  equal(reversal.currency, payment.currency, 'reversal currency');
  return reversal;
}

export function checkReceiptInputs(payment: Row<'payments'>) {
  const inputs = payment.receiptInputs;
  if (
    !inputs ||
    inputs.issuer.id !== payment.businessId ||
    inputs.customer.id !== payment.customerId ||
    inputs.amount !== payment.amount ||
    inputs.receivedDate !== payment.effectiveDate ||
    inputs.method !== payment.method ||
    inputs.reference !== payment.reference ||
    inputs.purpose !== payment.purpose
  ) {
    failure('corrupt_record', 'payment receipt inputs');
  }
  equal(inputs.currency, payment.currency, 'receipt inputs currency');
  return inputs;
}

export function documents(
  ops: Operations,
): Pick<
  LedgerPort,
  | 'setSequenceFloor'
  | 'reserveInvoice'
  | 'reserveReceipt'
  | 'finalise'
  | 'voidInvoice'
  | 'cancelInvoice'
  | 'cancelPeriod'
> {
  const { db } = ops;
  return {
    setSequenceFloor: (input) =>
      ops.write(
        'floor',
        commandSchema.extend({ kind: numberedKind, year, floor: positive }),
        input,
        ['document_sequences'],
        async (request, cx) => {
          const previous = await sequence(request.kind, request.year, cx);
          if (previous && request.floor < previous.floor)
            failure('invalid_state', 'sequence floor can only increase');
          if (previous?.floor === request.floor)
            return {
              subject: 'sequence',
              result: { id: previous.id },
              unchanged: true,
            };
          if (previous?.exhausted) failure('sequence_exhausted');
          const now = cx.timestamp;
          const identity = previous
            ? edited(previous, now)
            : { ...created(cx), kind: request.kind, year: request.year };
          const { id, v, businessId, kind, year, revision, updatedAt } =
            identity;
          await db.put('document_sequences', {
            id,
            v,
            businessId,
            kind,
            year,
            revision,
            updatedAt,
            floor: validateSequence(request.floor),
            next: sequenceAtFloor(previous?.next, request.floor),
            exhausted: false,
          });
          return { subject: 'sequence', result: { id } };
        },
      ),
    reserveInvoice: (input) =>
      ops.write(
        'reserveInvoice',
        documentCommand,
        input,
        invoiceStores,
        async (request, cx) => {
          const invoice = await db.getOwned(
            'invoices',
            request.id,
            cx.business.id,
          );
          checkRevision(invoice, request.expectedRevision);
          assertInvoiceTransition(invoice.state, 'pending_pdf', {
            obligationKind:
              invoice.origin.kind === 'recurring' ? 'period' : 'invoice',
          });
          const customer = await db.getOwned(
            'customers',
            invoice.customerId,
            cx.business.id,
          );
          if (customer.archivedAt)
            failure('invalid_state', 'archived customer');
          const { rows, calculation: baseCalculation } = await invoiceLines(
            db,
            invoice,
          );
          const currency = currencyOf(invoice);
          const { origin } = invoice;
          let calculation = baseCalculation;
          let context: IdentityContext;
          let dueDate = invoice.issueDate;
          let stage: FrozenStage | undefined;
          let period: FrozenPeriod | undefined;
          let applied: string | undefined;
          let stillDue: string | undefined;
          let liveKey: string | undefined;
          let chargeDescription: string | undefined;
          const claimed = await claim('invoice', invoice.issueDate, cx);
          if (origin.kind === 'deposit' || origin.kind === 'final') {
            const project = await db.getOwned(
              'projects',
              origin.projectId,
              cx.business.id,
            );
            if (project.customerId !== invoice.customerId)
              failure('scope_mismatch', 'stage customer');
            requireSameCurrency(currency, currencyOf(project.terms));
            const state = await projectContext(db, project);
            context = { obligation: origin.kind };
            const { identifier } = documentIdentity(
              {
                kind: 'invoice',
                documentDate: invoice.issueDate,
                sequence: claimed.number,
                customerName: customer.name,
              },
              context,
            );
            const reservation = stageInvoiceReservation(
              state,
              origin.kind,
              invoice.id,
              identifier,
            );
            const { agreedTotal, depositPercent, deposit, final } =
              reservation.terms;
            stage = {
              projectId: project.id,
              stage: origin.kind,
              description: project.description,
              agreedTotal,
              depositPercent,
              deposit,
              final,
              depositInvoiceId: reservation.depositInvoiceId,
              depositIdentifier:
                origin.kind === 'final'
                  ? state.depositInvoices[0]?.identifier
                  : undefined,
            };
            calculation = reservation.calculation;
            chargeDescription = `${project.description} — ${origin.kind === 'deposit' ? 'Deposit' : 'Final balance'}`;
            liveKey = `stage:${project.id}:${origin.kind}`;
            await db.put('projects', {
              ...edited(project, cx.timestamp),
              state: 'active',
              firstReservedAt: project.firstReservedAt ?? cx.timestamp,
              ...(origin.kind === 'deposit'
                ? { depositInvoiceId: invoice.id }
                : { finalInvoiceId: invoice.id }),
            });
          } else if (origin.kind === 'recurring') {
            const plan = await db.getOwned(
              'recurring_plans',
              origin.planId,
              cx.business.id,
            );
            if (plan.customerId !== invoice.customerId)
              failure('scope_mismatch', 'period customer');
            requireSameCurrency(currency, currencyOf(plan.schedule));
            const row = await resolvePeriod(db, cx, plan, origin.periodIndex);
            const charge = recurringInvoiceCharge(
              await periodObligation(db, row),
            );
            calculation = charge.calculation;
            dueDate = invoiceDueDate(invoice.issueDate, {
              kind: 'recurring',
              periodDueDate: charge.dueDate,
            });
            period = periodDetails(row);
            context = { obligation: 'recurring', periods: [period] };
            ({ applied, stillDue } = charge);
            chargeDescription = period.description;
            liveKey = `period:${row.id}`;
            await db.put('billing_periods', {
              ...edited(row, cx.timestamp),
              invoiceId: invoice.id,
            });
          } else {
            context = { obligation: origin.kind };
            for (const row of rows) {
              if (!row.serviceId) continue;
              await db.getOwned('services', row.serviceId, cx.business.id);
            }
          }
          if (!period) {
            const terms =
              invoice.terms?.kind === 'explicit'
                ? invoice.terms
                : {
                    kind: 'calendar_days' as const,
                    days: invoice.terms?.days ?? cx.settings.termDays,
                  };
            dueDate = invoiceDueDate(invoice.issueDate, terms);
          }
          const document = await reserveDocument(
            'invoice',
            invoice.id,
            invoice.issueDate,
            customer.name,
            context,
            claimed,
            cx,
          );
          const lines = calculation.lines.map((line, index) => ({
            ...line,
            description: chargeDescription ?? rows[index]!.description,
            serviceId: rows[index]?.serviceId,
          }));
          for (const [position, line] of lines.entries()) {
            const previous = rows[position];
            const identity = previous ?? {
              id: cx.newId(),
              v: 1 as const,
              businessId: invoice.businessId,
              invoiceId: invoice.id,
              position,
              createdAt: cx.timestamp,
            };
            await db.put('invoice_items', {
              ...identity,
              ...line,
              updatedAt: cx.timestamp,
            });
          }
          const totals = {
            subtotal: calculation.subtotal,
            discount: calculation.discount,
            total: calculation.total,
          };
          const payload: NonNullable<Row<'invoices'>['payload']> = {
            ...(await parties(db, cx, customer)),
            version: 1,
            renderer: renderProfile,
            identifier: document.identifier!,
            issueDate: invoice.issueDate,
            dueDate,
            currency,
            ...totals,
            lines,
            notes: invoice.notes ?? cx.settings.notes,
            termsLine: cx.settings.termsLine,
            stage,
            period,
            applied,
            stillDue,
          };
          await db.put('invoices', {
            ...edited(invoice, cx.timestamp),
            ...totals,
            state: 'pending_pdf',
            documentId: document.id,
            dueDate,
            payload,
            ...(period ? { periodId: period.id } : {}),
            ...(liveKey ? { liveKey } : {}),
          });
          return {
            subject: 'invoice',
            result: { id: invoice.id, documentId: document.id },
            effectiveDate: invoice.issueDate,
          };
        },
      ),
    reserveReceipt: (input) =>
      ops.write(
        'reserveReceipt',
        commandSchema.extend({ paymentId: id }),
        input,
        receiptStores,
        async (request, cx) => {
          const payment = await db.getOwned(
            'payments',
            request.paymentId,
            cx.business.id,
          );
          await db.getOwned('customers', payment.customerId, cx.business.id);
          if (payment.kind === 'reversal' || (await findReversal(db, payment)))
            failure('invalid_state', 'payment cannot have a receipt');
          const receiptInputs = checkReceiptInputs(payment);
          await checkReceiptLinks(db, payment);
          const current = await findReceipt(db, payment);
          if (current) {
            if (current.receipt.state === 'void')
              failure('invalid_state', 'void receipt');
            return {
              subject: 'receipt',
              result: {
                id: current.receipt.id,
                documentId: current.document.id,
              },
              unchanged: true,
            };
          }
          assertReceiptTransition(
            { paymentId: payment.id, state: 'confirmed' },
            undefined,
            'pending_pdf',
          );
          const identity = created(cx);
          const periods = receiptInputs.allocations.flatMap((entry) =>
            entry.period ? [entry.period] : [],
          );
          const context: IdentityContext = periods.length
            ? { obligation: 'recurring', periods }
            : {
                obligation:
                  receiptInputs.allocations[0]?.invoiceOrigin ?? 'standalone',
              };
          const claimed = await claim('receipt', cx.today, cx);
          const document = await reserveDocument(
            'receipt',
            identity.id,
            cx.today,
            receiptInputs.customer.name,
            context,
            claimed,
            cx,
          );
          await db.add('receipts', {
            id: identity.id,
            v: 1,
            businessId: payment.businessId,
            paymentId: payment.id,
            customerId: payment.customerId,
            currency: payment.currency,
            createdAt: cx.timestamp,
            state: 'pending_pdf',
            documentId: document.id,
            receiptDate: cx.today,
            payload: {
              ...receiptInputs,
              renderer: renderProfile,
              identifier: document.identifier!,
              receiptDate: cx.today,
            },
          });
          return {
            subject: 'receipt',
            result: { id: identity.id, documentId: document.id },
          };
        },
      ),
    finalise: async (input) => {
      const {
        blob,
        sha256: claimed,
        ...command
      } = decode(pdfRequest, input, 'finalise');
      const { blob: original, ...asset } = await preparePdf(blob, claimed);
      const result = await ops.write(
        'finalise',
        pdfRequest.omit({ blob: true }).extend({
          sha256: hash,
          byteLength: positive,
          mime: z.literal('application/pdf'),
        }),
        { ...command, ...asset },
        [...invoiceStores, ...receiptStores, 'document_blobs'],
        async (request, cx) => {
          const document = await db.getOwned(
            'documents',
            request.id,
            cx.business.id,
          );
          if (
            document.state === 'issued' &&
            document.payloadVersion === request.payloadVersion &&
            document.sha256 === request.sha256 &&
            document.byteLength === request.byteLength
          ) {
            await checkDocumentOwner(db, document);
            await binaryOf(db, document);
            return {
              subject: 'document',
              result: { id: document.id, documentId: document.id },
              unchanged: true,
            };
          }
          checkRevision(document, request.expectedRevision);
          if (
            document.state !== 'pending_pdf' ||
            document.payloadVersion !== request.payloadVersion
          ) {
            failure('invalid_state', 'reservation or payload version');
          }
          if (document.kind === 'invoice') {
            const invoice = await db.getOwned(
              'invoices',
              document.ownerId!,
              cx.business.id,
            );
            await invoiceDocument(db, invoice);
            await invoiceLines(db, invoice);
            await checkInvoiceDependencies(db, invoice);
            assertInvoiceTransition(invoice.state, 'issued', {
              obligationKind: invoice.periodId ? 'period' : 'invoice',
              activeAllocationId: invoice.activeAllocationId,
            });
            await db.put('invoices', {
              ...edited(invoice, cx.timestamp),
              state: 'issued',
            });
          } else if (document.kind === 'receipt') {
            const receipt = await db.getOwned(
              'receipts',
              document.ownerId!,
              cx.business.id,
            );
            const payment = await db.getOwned(
              'payments',
              receipt.paymentId,
              cx.business.id,
            );
            await receiptDocument(db, receipt, payment);
            checkReceiptInputs(payment);
            const reversal = await findReversal(db, payment);
            assertReceiptTransition(
              {
                paymentId: payment.id,
                state: reversal ? 'reversed' : 'confirmed',
              },
              receipt,
              'issued',
            );
            await checkReceiptLinks(db, payment);
            await db.put('receipts', {
              ...receipt,
              state: 'issued',
              issuedAt: cx.timestamp,
            });
          } else failure('invalid_state', 'not an issuable document');
          await db.add('document_blobs', {
            id: document.id,
            v: 1,
            businessId: document.businessId,
            blob: original,
          });
          await db.put('documents', {
            ...edited(document, cx.timestamp),
            ...asset,
            state: 'issued',
            issuedAt: cx.timestamp,
            artifact: 'original',
          });
          return {
            subject: 'document',
            result: { id: document.id, documentId: document.id },
          };
        },
      );
      return {
        ...result,
        original: await readOriginal(
          ops,
          command.businessId,
          result.id,
          command.generation,
        ),
      };
    },
    voidInvoice: (input) =>
      ops.write(
        'voidInvoice',
        documentCommand.extend({ reason: text }),
        input,
        invoiceStores,
        (request, cx) => terminateInvoice(request, cx, 'void', cx.today),
      ),
    cancelInvoice: (input) =>
      ops.write(
        'cancelInvoice',
        correction,
        input,
        invoiceStores,
        (request, cx) =>
          terminateInvoice(request, cx, 'cancelled', request.effectiveDate),
      ),
    cancelPeriod: (input) =>
      ops.write(
        'cancelPeriod',
        correction,
        input,
        invoiceStores,
        async (request, cx) => {
          const period = await db.getOwned(
            'billing_periods',
            request.id,
            cx.business.id,
          );
          checkRevision(period, request.expectedRevision);
          const reason = request.reason.trim();
          if (request.effectiveDate > cx.today)
            failure('validation', 'future cancellation');
          assertPeriodCancellation(await periodObligation(db, period), reason);
          await db.put('billing_periods', {
            ...edited(period, cx.timestamp),
            state: 'cancelled',
            reason,
            effectiveDate: request.effectiveDate,
          });
          return {
            subject: 'period',
            result: { id: period.id },
            reason,
            effectiveDate: request.effectiveDate,
          };
        },
      ),
  };

  async function sequence(
    kind: 'invoice' | 'receipt',
    year: number,
    cx: Mutation,
  ) {
    const raw = await db
      .rows('document_sequences')
      .where('[businessId+kind+year]')
      .equals([cx.business.id, kind, year])
      .first();
    return raw && db.owned('document_sequences', raw, cx.business.id);
  }

  async function claim(
    kind: 'invoice' | 'receipt',
    documentDate: string,
    cx: Mutation,
  ) {
    const year = Number(documentNamespace(kind, documentDate).year);
    const previous = await sequence(kind, year, cx);
    if (previous?.exhausted) failure('sequence_exhausted');
    const floor = previous?.floor ?? FIRST_SEQUENCE;
    const number = sequenceAtFloor(previous?.next, floor);
    const exhausted = number === Number.MAX_SAFE_INTEGER;
    const identity = previous ? edited(previous, cx.timestamp) : created(cx);
    const { id, v, businessId, revision, updatedAt } = identity;
    await db.put('document_sequences', {
      id,
      v,
      businessId,
      kind,
      year,
      floor,
      revision,
      updatedAt,
      exhausted,
      ...(exhausted ? {} : { next: nextSequence(number) }),
    });
    return { year, number };
  }

  async function reserveDocument(
    kind: 'invoice' | 'receipt',
    ownerId: string,
    documentDate: string,
    customerName: string,
    context: IdentityContext,
    claim: { number: number; year: number },
    cx: Mutation,
  ) {
    const { identifier, filename } = documentIdentity(
      { kind, documentDate, sequence: claim.number, customerName },
      context,
    );
    const document: Row<'documents'> = {
      ...created(cx),
      kind,
      state: 'pending_pdf',
      mime: 'application/pdf',
      ownerId,
      ownerKey: `${kind}:${ownerId}`,
      identifier,
      foldedIdentifier: identifier.toLowerCase(),
      filename,
      year: claim.year,
      sequence: claim.number,
      payloadVersion: 1,
      renderer: renderProfile,
    };
    await db.add('documents', document);
    return document;
  }

  async function terminateInvoice(
    request: z.infer<typeof documentCommand> & { reason: string },
    cx: Mutation,
    state: 'void' | 'cancelled',
    effectiveDate: string,
  ) {
    const invoice = await db.getOwned('invoices', request.id, cx.business.id);
    checkRevision(invoice, request.expectedRevision);
    const reason = request.reason.trim();
    if (
      effectiveDate > cx.today ||
      (state === 'cancelled' && effectiveDate < invoice.issueDate)
    ) {
      failure('validation', 'invoice cancellation date');
    }
    assertInvoiceTransition(invoice.state, state, {
      obligationKind: invoice.periodId ? 'period' : 'invoice',
      activeAllocationId: invoice.activeAllocationId,
      reason,
    });
    const document = await invoiceDocument(db, invoice);
    await checkInvoiceDependencies(db, invoice);
    if (invoice.periodId) {
      const period = await db.getOwned(
        'billing_periods',
        invoice.periodId,
        cx.business.id,
      );
      const updated = edited(period, cx.timestamp);
      delete updated.invoiceId;
      await db.put('billing_periods', updated);
    } else if (invoice.projectId && invoice.stage) {
      const project = await db.getOwned(
        'projects',
        invoice.projectId,
        cx.business.id,
      );
      if (invoice.stage === 'deposit' && project.finalInvoiceId)
        failure('invalid_state', 'dependent final invoice');
      const updated = edited(project, cx.timestamp);
      delete updated[
        invoice.stage === 'deposit' ? 'depositInvoiceId' : 'finalInvoiceId'
      ];
      await db.put('projects', updated);
    }
    const updated = edited(invoice, cx.timestamp);
    delete updated.liveKey;
    await db.put('invoices', { ...updated, state, reason, effectiveDate });
    await db.put('documents', {
      ...edited(document, cx.timestamp),
      state,
      reason,
      effectiveDate,
      ...(state === 'void' ? { voidAt: cx.timestamp } : {}),
    });
    return {
      subject: 'invoice' as const,
      result: { id: invoice.id, documentId: document.id },
      reason,
      effectiveDate,
    };
  }
}

async function checkInvoiceDependencies(
  db: LedgerDatabase,
  invoice: Row<'invoices'>,
) {
  await liveAllocation(db, invoice, 'invoice');
  if (invoice.periodId) {
    const period = await db.getOwned(
      'billing_periods',
      invoice.periodId,
      invoice.businessId,
    );
    const obligation = await periodObligation(db, period);
    if (obligation.invoice?.id !== invoice.id || period.state !== 'open')
      failure('corrupt_record', 'period reservation');
  }
  if (invoice.projectId) {
    const project = await db.getOwned(
      'projects',
      invoice.projectId,
      invoice.businessId,
    );
    const context = await projectContext(db, project);
    const stage =
      invoice.stage === 'deposit'
        ? context.depositInvoices[0]
        : context.finalInvoices[0];
    if (stage?.invoiceId !== invoice.id || project.state !== 'active')
      failure('corrupt_record', 'stage reservation');
  }
}

export async function checkDocumentOwner(
  db: LedgerDatabase,
  document: Row<'documents'>,
) {
  if (document.kind === 'invoice') {
    const invoice = await db.getOwned(
      'invoices',
      document.ownerId!,
      document.businessId,
    );
    const ownerDocument = await invoiceDocument(db, invoice);
    if (ownerDocument.id !== document.id)
      failure('corrupt_record', 'invoice owner');
  } else if (document.kind === 'receipt') {
    const receipt = await db.getOwned(
      'receipts',
      document.ownerId!,
      document.businessId,
    );
    const payment = await db.getOwned(
      'payments',
      receipt.paymentId,
      document.businessId,
    );
    checkReceiptInputs(payment);
    const reversal = await findReversal(db, payment);
    if (
      (receipt.state === 'pending_pdf' && reversal) ||
      (receipt.state === 'void' && !reversal)
    ) {
      failure('corrupt_record', 'receipt reversal state');
    }
    const ownerDocument = await receiptDocument(db, receipt, payment);
    if (ownerDocument.id !== document.id)
      failure('corrupt_record', 'receipt owner');
  }
}

async function binaryOf(db: LedgerDatabase, document: Row<'documents'>) {
  if (document.artifact !== 'original')
    failure('invalid_state', 'original unavailable');
  const raw = await db.rows('document_blobs').get(document.id);
  if (!raw) failure('corrupt_record', 'missing original bytes');
  const { blob } = db.owned('document_blobs', raw, document.businessId);
  if (blob.type !== document.mime || blob.size !== document.byteLength)
    failure('corrupt_record', 'binary metadata');
  return blob;
}

export async function readOriginal(
  ops: Operations,
  businessId: string,
  documentId: string,
  generation?: string,
) {
  const { db } = ops;
  const result = await db.run(
    'r',
    [
      'businesses',
      'settings',
      'documents',
      'invoices',
      'receipts',
      'payments',
      'document_blobs',
    ],
    async () => {
      const { settings } = await ops.scoped(businessId);
      if (generation && settings.generation !== generation)
        failure('stale_generation');
      const metadata = await db.getOwned('documents', documentId, businessId);
      await checkDocumentOwner(db, metadata);
      return { metadata, blob: await binaryOf(db, metadata) };
    },
  );
  if (
    (await sha256(await result.blob.arrayBuffer())) !== result.metadata.sha256
  ) {
    failure('corrupt_record', 'original digest');
  }
  return result;
}

export async function checkReceiptLinks(
  db: LedgerDatabase,
  payment: Row<'payments'>,
) {
  const inputs = checkReceiptInputs(payment);
  const stored = await db
    .rows('payment_allocations')
    .where('[paymentId+targetKind+targetId]')
    .between(
      [payment.id, 'invoice', ''],
      [payment.id, 'period', '\uffff'],
      true,
      true,
    )
    .limit(inputs.allocations.length + 1)
    .toArray();
  if (stored.length !== inputs.allocations.length)
    failure('corrupt_record', 'payment allocation count');
  const expected = new Map(
    inputs.allocations.map((entry) => [entry.id, entry]),
  );
  const currency = currencyOf(payment);
  for (const raw of stored) {
    const allocation = db.owned('payment_allocations', raw, payment.businessId);
    const entry = expected.get(allocation.id);
    if (
      !entry ||
      entry.targetId !== allocation.targetId ||
      entry.targetKind !== allocation.targetKind ||
      entry.amount !== allocation.amount ||
      allocation.reversedAllocationId
    )
      failure('corrupt_record', 'receipt allocation set');
    equal(allocation.currency, payment.currency, 'receipt allocation currency');
    const row =
      allocation.targetKind === 'invoice'
        ? await db.getOwned('invoices', allocation.targetId, payment.businessId)
        : await db.getOwned(
            'billing_periods',
            allocation.targetId,
            payment.businessId,
          );
    if (row.customerId !== payment.customerId)
      failure('corrupt_record', 'receipt allocation customer');
    if ('origin' in row) {
      const document = await invoiceDocument(db, row);
      if (
        entry.identifier !== document.identifier ||
        entry.invoiceOrigin !== row.origin.kind ||
        entry.period
      ) {
        failure('corrupt_record', 'receipt invoice snapshot');
      }
      equal(entry.stage, row.payload?.stage, 'receipt stage snapshot');
    } else {
      equal(entry.period, periodDetails(row), 'receipt period snapshot');
    }
    await liveAllocation(db, row, allocation.targetKind);
    if (row.activeAllocationId !== allocation.id)
      failure('corrupt_record', 'receipt link no longer live');
  }
  if (payment.kind === 'allocated') {
    const total = storedDomain(() =>
      aggregateMoney(
        currency,
        stored.map(({ amount }) => ({ currency, amount })),
      ),
    );
    equal(total.amount, payment.amount, 'receipt allocation total');
  }
  return stored;
}
