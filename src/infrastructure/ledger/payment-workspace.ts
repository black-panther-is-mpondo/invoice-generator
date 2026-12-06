import Dexie from 'dexie';
import { z } from 'zod';
import type {
  PaymentLedger,
  PaymentListItem,
  PaymentCursor,
} from '../../application/payment-workspace';
import type { Operations } from './core';
import { decode, failure } from './database';
import {
  checkReceiptInputs,
  findReceipt,
  findReversal,
  receiptStores,
} from './documents';
import { connectLedger } from './index';
import { code, date, id } from './schema';
import { normalizedName } from './directory';

const cursor = z.strictObject({ currencyCode: code, effectiveDate: date, id });
const query = z.strictObject({
  projectId: id.optional(),
  customerId: id.optional(),
  planId: id.optional(),
  currencyCode: code.optional(),
  prefix: z.string().max(65536).optional(),
  from: date.optional(),
  through: date.optional(),
  after: cursor.optional(),
  limit: z.int().min(1).max(100).optional(),
});

/** Reuse the same Operations instance: no second database or financial writer. */
export function connectPayments(ops: Operations): PaymentLedger {
  const ledger = connectLedger(ops);
  const { db } = ops;
  return {
    confirmPayment: ledger.confirmPayment,
    reversePayment: ledger.reversePayment,
    duplicateCandidates: ledger.duplicateCandidates,
    invoiceDetail: ledger.invoiceDetail,
    invoiceToday: ledger.invoiceToday,
    reserveReceipt: ledger.reserveReceipt,
    finalise: ledger.finalise,
    original: ledger.original,
    logoOriginal: ledger.logoOriginal,
    paymentDetail: (scope, rawId) =>
      ops.read(scope, receiptStores, async (businessId, { settings }) => {
        const payment = await db.getOwned(
          'payments',
          decode(id, rawId, 'payment'),
          businessId,
        );
        if (payment.kind === 'reversal')
          failure('invalid_state', 'open the original payment');
        const detail = await ledger.payment(scope, payment.id);
        const linked = await findReceipt(db, payment);
        const reversal = await findReversal(db, payment);
        return {
          ...detail,
          generation: settings.generation,
          receipt: linked && {
            id: linked.receipt.id,
            payload: linked.receipt.payload,
            document: linked.document,
          },
          reversal: reversal && {
            id: reversal.id,
            amount: reversal.amount,
            effectiveDate: reversal.effectiveDate,
            reason: reversal.reason!,
          },
        };
      }),
    listPayments: (scope, input = {}) =>
      ops.read(scope, receiptStores, async (businessId) => {
        const {
          projectId,
          customerId,
          planId,
          currencyCode,
          prefix = '',
          from = '0001-01-01',
          through = '9999-12-31',
          after,
          limit = 25,
        } = decode(query, input, 'payment list');
        if (
          from > through ||
          (after &&
            ((currencyCode && after.currencyCode !== currencyCode) ||
              after.effectiveDate < from ||
              after.effectiveDate > through))
        )
          failure('validation', 'payment date range or cursor');
        if (projectId) await db.getOwned('projects', projectId, businessId);
        if (customerId) await db.getOwned('customers', customerId, businessId);
        if (planId) await db.getOwned('recurring_plans', planId, businessId);
        const search = normalizedName(prefix);
        const items: PaymentListItem[] = [];
        let position: PaymentCursor | undefined = after;
        // Stable descending (currency, date, primary UUID); no PDF blob reads.
        // Across currencies the groups are separate, each newest first.
        while (items.length <= limit) {
          const range = db
            .rows('payments')
            .where('[businessId+currency.code+effectiveDate]')
            .between(
              [
                businessId,
                currencyCode ?? Dexie.minKey,
                currencyCode ? from : Dexie.minKey,
              ],
              position
                ? [businessId, position.currencyCode, position.effectiveDate]
                : [
                    businessId,
                    currencyCode ?? Dexie.maxKey,
                    currencyCode ? through : Dexie.maxKey,
                  ],
              true,
              true,
            )
            .reverse();
          const boundary = position;
          const batch = await range
            .filter(
              (row) =>
                !boundary ||
                row.currency.code !== boundary.currencyCode ||
                row.effectiveDate !== boundary.effectiveDate ||
                row.id < boundary.id,
            )
            .limit(64)
            .toArray();
          for (const raw of batch) {
            const row = db.owned('payments', raw, businessId);
            if (customerId && row.customerId !== customerId) continue;
            if (
              row.kind === 'reversal' ||
              row.effectiveDate < from ||
              row.effectiveDate > through
            )
              continue;
            const content = checkReceiptInputs(row);
            if (
              planId &&
              !content.allocations.some(
                (allocation) => allocation.period?.planId === planId,
              )
            )
              continue;
            if (
              projectId &&
              !content.allocations.some(
                (allocation) => allocation.stage?.projectId === projectId,
              )
            )
              continue;
            const linked = await findReceipt(db, row);
            if (
              search &&
              ![
                content.customer.name,
                content.reference ?? '',
                linked?.document.identifier ?? '',
                ...content.allocations.map(
                  (allocation) => allocation.identifier ?? '',
                ),
              ].some((value) => normalizedName(value).startsWith(search))
            )
              continue;
            const reversal = await findReversal(db, row);
            items.push({
              id: row.id,
              customerName: content.customer.name,
              currency: row.currency,
              amount: row.amount,
              effectiveDate: row.effectiveDate,
              kind: row.kind,
              reversed: Boolean(reversal),
              reference: content.reference,
              receipt: linked && {
                identifier: linked.receipt.payload.identifier,
                state: linked.document.state,
              },
            });
            if (items.length > limit) break;
          }
          if (batch.length < 64) break;
          const last = batch.at(-1)!;
          position = {
            currencyCode: last.currency.code,
            effectiveDate: last.effectiveDate,
            id: last.id,
          };
        }
        const more = items.length > limit;
        if (more) items.pop();
        const last = items.at(-1);
        return {
          items,
          next:
            more && last
              ? {
                  currencyCode: last.currency.code,
                  effectiveDate: last.effectiveDate,
                  id: last.id,
                }
              : undefined,
        };
      }),
  };
}
