import Dexie from 'dexie';
import { z } from 'zod';
import type { LedgerPort } from '../../application/ledger';
import { aggregateMoney, negatePosted } from '../../domain/money';
import { MAX_RECURRING_PERIODS } from '../../domain/recurring';
import { scopeSchema } from './core';
import type { LedgerOptions, Operations } from './core';
import { decode, failure, storedDomain } from './database';
import type { LedgerDatabase } from './database';
import {
  checkDocumentOwner,
  checkReceiptInputs,
  checkReceiptLinks,
  documents,
  findReversal,
  readOriginal,
  receiptStores,
} from './documents';
import { draftOperations } from './drafts';
import { invoiceReviewStores, prepareInvoiceReview } from './invoice-review';
import {
  currencyOf,
  equal,
  invoiceDocument,
  invoiceLines,
  liveAllocation,
  periodObligation,
  projectContext,
} from './graph';
import { allocationsFor, payments } from './payments';
import { recurringOperations, scheduleOf } from './recurrence';
import { date, id, positive } from './schema';
import { connectWorkspace, workspaceOperations } from './workspace';

const owners = ['documents', 'invoices', 'receipts', 'payments'] as const;
const pageLimit = positive.max(100);
const pageById = z.strictObject({
  after: id.optional(),
  limit: pageLimit.optional(),
});
const pageByDate = z.strictObject({
  after: date.optional(),
  limit: pageLimit.optional(),
});

export function createLedger(options: LedgerOptions = {}): LedgerPort {
  return connectLedger(workspaceOperations(options));
}

/** Internal composition entry for isolated lifecycle and failure-injection tests. */
export function connectLedger(ops: Operations): LedgerPort {
  const { db } = ops;
  const read = ops.read.bind(ops);

  const owned = <
    K extends
      | 'invoices'
      | 'projects'
      | 'recurring_plans'
      | 'receipts'
      | 'payments'
      | 'documents',
  >(
    table: K,
    rawId: string,
    businessId: string,
  ) => db.getOwned(table, decode(id, rawId, table), businessId);

  return {
    ...connectWorkspace(ops),
    ...draftOperations(ops),
    ...recurringOperations(ops),
    ...documents(ops),
    ...payments(ops),
    reviewInvoice: async (scope, id) =>
      read(scope, invoiceReviewStores, async (businessId, { settings }) => {
        const invoice = await owned('invoices', id, businessId);
        const { review } = await prepareInvoiceReview(db, invoice, settings);
        return { id: invoice.id, expectedRevision: invoice.revision, review };
      }),
    invoice: async (scope, id) =>
      read(
        scope,
        [
          'invoices',
          'invoice_items',
          'documents',
          'payments',
          'payment_allocations',
        ],
        async (businessId) => {
          const invoice = await owned('invoices', id, businessId);
          if (invoice.state !== 'draft') await invoiceDocument(db, invoice);
          if (!invoice.periodId) await liveAllocation(db, invoice, 'invoice');
          const { lines, calculation } = await invoiceLines(db, invoice);
          return { invoice, lines, calculation };
        },
      ),
    payment: async (scope, id) =>
      read(scope, receiptStores, async (businessId) => {
        const payment = await owned('payments', id, businessId);
        const allocations = await allocationsFor(db, payment);
        const reversal = await findReversal(db, payment);
        if (payment.kind === 'reversal') {
          if (reversal) failure('corrupt_record', 'reversed compensation');
          const original = await db.getOwned(
            'payments',
            payment.reversesPaymentId!,
            businessId,
          );
          if ((await findReversal(db, original))?.id !== payment.id)
            failure('corrupt_record', 'compensation relationship');
          await checkCompensation(db, original, payment);
        } else {
          checkReceiptInputs(payment);
          if (reversal) await checkCompensation(db, payment, reversal);
          else await checkReceiptLinks(db, payment);
        }
        return { payment, allocations, reversalId: reversal?.id };
      }),
    receipt: async (scope, id) =>
      read(scope, owners, async (businessId) => {
        const receipt = await owned('receipts', id, businessId);
        const metadata = await db.getOwned(
          'documents',
          receipt.documentId,
          businessId,
        );
        await checkDocumentOwner(db, metadata);
        if (metadata.ownerId !== receipt.id || metadata.kind !== 'receipt')
          failure('corrupt_record', 'receipt owner');
        return receipt;
      }),
    project: async (scope, id) =>
      read(
        scope,
        [
          'projects',
          'invoices',
          'documents',
          'payments',
          'payment_allocations',
        ],
        async (businessId) => {
          const project = await owned('projects', id, businessId);
          await projectContext(db, project);
          return project;
        },
      ),
    projectHistory: async (scope, rawId, page = {}) =>
      read(scope, ['projects', 'invoices', 'documents'], async (businessId) => {
        const project = await owned('projects', rawId, businessId);
        const { after, limit = 50 } = decode(
          pageById,
          page,
          'project history page',
        );
        const rows = await db
          .rows('invoices')
          .where('[projectId+id]')
          .between(
            [project.id, after ?? Dexie.minKey],
            [project.id, Dexie.maxKey],
            false,
            false,
          )
          .limit(limit)
          .toArray();
        return Promise.all(
          rows.map(async (raw) => {
            const row = db.owned('invoices', raw, businessId);
            if (
              row.projectId !== project.id ||
              row.customerId !== project.customerId
            )
              failure('corrupt_record', 'project history');
            if (row.state !== 'draft') await invoiceDocument(db, row);
            return row;
          }),
        );
      }),
    plan: async (scope, id) =>
      read(scope, ['recurring_plans'], async (businessId) => {
        const plan = await owned('recurring_plans', id, businessId);
        scheduleOf(plan);
        return plan;
      }),
    periods: async (scope, id, page = {}) =>
      read(scope, receiptStores, async (businessId) => {
        const plan = await owned('recurring_plans', id, businessId);
        const { after, limit = 50 } = decode(pageByDate, page, 'period page');
        const rows = await db
          .rows('billing_periods')
          .where('[planId+start]')
          .between(
            [plan.id, after ?? Dexie.minKey],
            [plan.id, Dexie.maxKey],
            false,
            false,
          )
          .limit(limit)
          .toArray();
        return Promise.all(
          rows.map(async (raw) => {
            const row = db.owned('billing_periods', raw, businessId);
            await periodObligation(db, row);
            return row;
          }),
        );
      }),
    document: async (scope, id) =>
      read(scope, owners, async (businessId) => {
        const metadata = await owned('documents', id, businessId);
        await checkDocumentOwner(db, metadata);
        return metadata;
      }),
    original: async (scope, rawId) =>
      readOriginal(
        ops,
        decode(scopeSchema, scope, 'scope').businessId,
        decode(id, rawId, 'document'),
      ),
    pending: async (scope, page = {}) =>
      read(scope, owners, async (businessId) => {
        const { after, limit = 50 } = decode(pageById, page, 'pending page');
        const rows = await db
          .rows('documents')
          .where('[businessId+state+id]')
          .between(
            [businessId, 'pending_pdf', after ?? Dexie.minKey],
            [businessId, 'pending_pdf', Dexie.maxKey],
            false,
            false,
          )
          .limit(limit)
          .toArray();
        return Promise.all(
          rows.map(async (raw) => {
            const row = db.owned('documents', raw, businessId);
            await checkDocumentOwner(db, row);
            return row;
          }),
        );
      }),
    audit: async (scope, rawId) =>
      read(scope, ['audit_events'], async (businessId) => {
        const operationId = decode(id, rawId, 'operation');
        const rows = await db
          .rows('audit_events')
          .where('[businessId+operationId]')
          .equals([businessId, operationId])
          .limit(MAX_RECURRING_PERIODS)
          .toArray();
        return rows.map((raw) => db.owned('audit_events', raw, businessId));
      }),
  };
}

async function checkCompensation(
  db: LedgerDatabase,
  original: Awaited<ReturnType<typeof db.getOwned<'payments'>>>,
  reversal: typeof original,
) {
  checkReceiptInputs(original);
  const positive = await allocationsFor(db, original);
  const negative = await allocationsFor(db, reversal);
  if (
    positive.length !== negative.length ||
    positive.length !== original.receiptInputs!.allocations.length
  ) {
    failure('corrupt_record', 'compensation allocation count');
  }
  const snapshot = new Map(
    original.receiptInputs!.allocations.map((entry) => [entry.id, entry]),
  );
  const byId = new Map(negative.map((row) => [row.reversedAllocationId, row]));
  const currency = currencyOf(original);
  for (const row of positive) {
    const offset = byId.get(row.id);
    const entry = snapshot.get(row.id);
    if (
      !offset ||
      row.liveKey ||
      !entry ||
      entry.targetKind !== row.targetKind ||
      entry.targetId !== row.targetId ||
      entry.amount !== row.amount ||
      offset.targetId !== row.targetId ||
      offset.targetKind !== row.targetKind ||
      offset.amount !== negatePosted(row.amount, currency)
    ) {
      failure('corrupt_record', 'compensation allocation');
    }
  }
  if (original.kind === 'allocated') {
    const sum = storedDomain(() =>
      aggregateMoney(
        currency,
        positive.map((allocation) => ({ currency, amount: allocation.amount })),
      ),
    );
    equal(sum.amount, original.amount, 'compensation total');
  }
}
