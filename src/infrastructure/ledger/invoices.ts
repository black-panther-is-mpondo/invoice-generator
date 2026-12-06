import { z } from 'zod';
import type {
  InvoiceDetail,
  InvoiceListItem,
  LedgerPort,
} from '../../application/ledger';
import { invoiceDueDate } from '../../domain/civil-date';
import { DomainError } from '../../domain/errors';
import { postedAmount } from '../../domain/money';
import { decode, failure } from './database';
import type { Operations } from './core';
import { scopeSchema } from './core';
import { normalizedName } from './directory';
import { documents, readOriginal } from './documents';
import { draftOperations } from './drafts';
import {
  currencyOf,
  invoiceDocument,
  invoiceLines,
  liveAllocation,
  obligationStores,
  periodObligation,
} from './graph';
import { invoiceReviewStores, prepareInvoiceReview } from './invoice-review';
import { date, id, code } from './schema';
import type { Row } from './schema';

const cursor = z.strictObject({ issueDate: date, id });
const query = z.strictObject({
  planId: id.optional(),
  customerId: id.optional(),
  prefix: z.string().max(65536).optional(),
  state: z
    .enum([
      'draft',
      'pending_pdf',
      'issued',
      'cancelled',
      'void',
      'open',
      'overdue',
      'paid',
      'zero',
      'period_cancelled',
    ])
    .optional(),
  currencyCode: code.optional(),
  from: date.optional(),
  through: date.optional(),
  order: z.enum(['newest', 'oldest']).optional(),
  after: cursor.optional(),
  limit: z.int().min(1).max(100).optional(),
});
const listStores = [...obligationStores, 'customers'] as const;

function draftDueDate(row: Row<'invoices'>, days: number) {
  if (row.origin.kind === 'recurring') return undefined;
  try {
    const terms =
      row.terms?.kind === 'explicit'
        ? row.terms
        : { kind: 'calendar_days' as const, days: row.terms?.days ?? days };
    return invoiceDueDate(row.issueDate, terms);
  } catch (error) {
    // A later default can move a previously valid inherited date beyond the calendar.
    if (!(error instanceof DomainError)) throw error;
    return undefined;
  }
}

export function invoiceOperations(
  ops: Operations,
): Pick<
  LedgerPort,
  | 'invoice'
  | 'invoiceDetail'
  | 'invoiceToday'
  | 'listInvoices'
  | 'reviewInvoice'
  | 'original'
> {
  const { db } = ops;
  const owned = (rawId: string, businessId: string) =>
    db.getOwned('invoices', decode(id, rawId, 'invoice'), businessId);

  async function summary(
    row: Row<'invoices'>,
    termDays: number,
    today: string,
    customers?: Map<string, Row<'customers'>>,
  ) {
    const { businessId, issueDate, origin, state, currency, total } = row;
    const unit = currencyOf(row);
    const customer =
      state === 'draft'
        ? (customers?.get(row.customerId) ??
          (await db.getOwned('customers', row.customerId, businessId)))
        : undefined;
    if (customer) customers?.set(customer.id, customer);
    const document =
      state === 'draft' ? undefined : await invoiceDocument(db, row);
    const dueDate =
      state === 'draft' ? draftDueDate(row, termDays) : row.dueDate;
    let settlement: InvoiceListItem['settlement'];
    if (state === 'issued') {
      const period =
        row.periodId &&
        (await periodObligation(
          db,
          await db.getOwned('billing_periods', row.periodId, businessId),
        ));
      const allocation = period
        ? period.activeAllocationId
        : await liveAllocation(db, row, 'invoice');
      if (period && period.state === 'cancelled')
        settlement = 'period_cancelled';
      else if (allocation) settlement = 'paid';
      else if (total === postedAmount('0', unit)) settlement = 'zero';
      else settlement = dueDate! < today ? 'overdue' : 'open';
    }
    const item: InvoiceListItem = {
      id: row.id,
      businessId,
      issueDate,
      dueDate,
      origin: origin.kind,
      state,
      currency,
      total,
      settlement,
      identifier: document?.identifier,
      customerName: customer?.name ?? row.payload!.customer.name,
    };
    return { item, customer, document };
  }

  return {
    invoiceToday: (scope) =>
      ops.read(scope, [], async (_, { business }) =>
        ops.today(business.timezone),
      ),
    reviewInvoice: (scope, rawId) =>
      ops.read(scope, invoiceReviewStores, async (businessId, context) => {
        const invoice = await owned(rawId, businessId);
        const { review } = await prepareInvoiceReview(db, invoice, context);
        return { id: invoice.id, expectedRevision: invoice.revision, review };
      }),
    invoice: (scope, rawId) =>
      ops.read(scope, [...listStores, 'invoice_items'], async (businessId) => {
        const invoice = await owned(rawId, businessId);
        if (invoice.state !== 'draft') await invoiceDocument(db, invoice);
        if (!invoice.periodId) await liveAllocation(db, invoice, 'invoice');
        const { lines, calculation } = await invoiceLines(db, invoice);
        return { invoice, lines, calculation };
      }),
    original: (scope, rawId) => {
      // The common reader verifies owner, scope, MIME, length and digest.
      return readOriginal(
        ops,
        decode(scopeSchema, scope, 'scope').businessId,
        decode(id, rawId, 'document'),
      );
    },
    invoiceDetail: (scope, rawId) =>
      ops.read(
        scope,
        [...listStores, 'invoice_items'],
        async (businessId, { business, settings }) => {
          const row = await owned(rawId, businessId);
          const { item, customer, document } = await summary(
            row,
            settings.termDays,
            ops.today(business.timezone),
          );
          const { rows, calculation } = await invoiceLines(db, row);
          const detail: InvoiceDetail = {
            ...item,
            document,
            revision: row.revision,
            generation: settings.generation,
            reason: row.reason,
            effectiveDate: row.effectiveDate,
            payload: row.payload,
          };
          if (customer)
            detail.draft = {
              generation: settings.generation,
              customer,
              calculation,
              dueDate: item.dueDate,
              input: {
                customerId: row.customerId,
                currencyCode: row.currency.code,
                origin: row.origin,
                issueDate: row.issueDate,
                terms: row.terms,
                discount: row.discountRule,
                notes: row.notes,
                lines: rows.map(
                  ({ id, description, quantity, unitRate, serviceId }) => ({
                    id,
                    description,
                    quantity,
                    unitRate,
                    serviceId,
                  }),
                ),
              },
            };
          return detail;
        },
      ),
    listInvoices: (scope, input = {}) =>
      ops.read(
        scope,
        listStores,
        async (businessId, { business, settings }) => {
          const {
            planId,
            customerId,
            prefix = '',
            state,
            currencyCode,
            from = '0001-01-01',
            through = '9999-12-31',
            order = 'newest',
            after,
            limit = 25,
          } = decode(query, input, 'invoice list');
          if (
            from > through ||
            (after && (after.issueDate < from || after.issueDate > through))
          )
            failure('validation', 'invoice date range or cursor');
          if (planId) await db.getOwned('recurring_plans', planId, businessId);
          if (customerId)
            await db.getOwned('customers', customerId, businessId);
          const descending = order === 'newest';
          const search = normalizedName(prefix);
          const today = ops.today(business.timezone);
          const items: InvoiceListItem[] = [];
          let position = after;
          // Index order ties on primary UUID. Duplicate dates retain the same order
          // in both the scan and the public continuation, including in reverse.
          while (items.length <= limit) {
            const range = db
              .rows('invoices')
              .where('[businessId+issueDate]')
              .between(
                [
                  businessId,
                  !descending && position ? position.issueDate : from,
                ],
                [
                  businessId,
                  descending && position ? position.issueDate : through,
                ],
                true,
                true,
              );
            if (descending) range.reverse();
            const boundary = position;
            const batch = await range
              .filter(
                (row) =>
                  !boundary ||
                  row.issueDate !== boundary.issueDate ||
                  (descending ? row.id < boundary.id : row.id > boundary.id),
              )
              .limit(64)
              .toArray();
            const customers = new Map<string, Row<'customers'>>();
            for (const raw of batch) {
              const row = db.owned('invoices', raw, businessId);
              if (customerId && row.customerId !== customerId) continue;
              if (
                planId &&
                (row.origin.kind !== 'recurring' ||
                  row.origin.planId !== planId)
              )
                continue;
              if (currencyCode && row.currency.code !== currencyCode) continue;
              if (
                state &&
                [
                  'draft',
                  'pending_pdf',
                  'issued',
                  'cancelled',
                  'void',
                ].includes(state) &&
                row.state !== state
              )
                continue;
              const { item } = await summary(
                row,
                settings.termDays,
                today,
                customers,
              );
              if (state && item.state !== state && item.settlement !== state)
                continue;
              if (
                !normalizedName(item.customerName).startsWith(search) &&
                !normalizedName(item.identifier ?? '').startsWith(search)
              )
                continue;
              items.push(item);
              if (items.length > limit) break;
            }
            if (batch.length < 64) break;
            position = batch.at(-1);
          }
          const more = items.length > limit;
          if (more) items.pop();
          const last = items.at(-1);
          return {
            items,
            next:
              more && last
                ? { id: last.id, issueDate: last.issueDate }
                : undefined,
          };
        },
      ),
  };
}

export function connectInvoices(ops: Operations) {
  const { saveDraft, duplicateDraft } = draftOperations(ops);
  const { cancelInvoice, voidInvoice, reserveInvoice, finalise } =
    documents(ops);
  const { listInvoices, invoiceDetail, invoiceToday, original, reviewInvoice } =
    invoiceOperations(ops);
  return {
    saveDraft,
    duplicateDraft,
    cancelInvoice,
    voidInvoice,
    listInvoices,
    invoiceDetail,
    invoiceToday,
    original,
    reviewInvoice,
    reserveInvoice,
    finalise,
  };
}
