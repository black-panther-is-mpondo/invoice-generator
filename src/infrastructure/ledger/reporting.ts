import Dexie from 'dexie';
import { z } from 'zod';
import type {
  ActivityRow,
  ObligationReportRow,
  ReportCursor,
  ReportingLedger,
} from '../../application/reporting';
import { lastDayOfMonth } from '../../domain/civil-date';
import { getCurrency, readFrozenCurrency } from '../../domain/currency';
import { aggregateMoney } from '../../domain/money';
import { recurringBatch } from '../../domain/recurring';
import {
  balanceAtCutoff,
  issuedAtCutoff,
  reportDates,
  reportTotals,
  settlementAtCutoff,
} from '../../domain/reporting';
import type { PeriodObligation } from '../../domain/settlement';
import type { Operations } from './core';
import { decode, failure } from './database';
import { checkReceiptInputs, findReversal } from './documents';
import {
  currencyOf,
  equal,
  invoiceDocument,
  invoiceObligation,
  obligationStores,
  periodObligation,
} from './graph';
import { scheduleOf } from './recurrence';
import { code, date, id } from './schema';
import type { Row } from './schema';

const stores = [
  ...obligationStores,
  'invoice_items',
  'customers',
  'receipts',
  'audit_events',
] as const;
const cursor = z.strictObject({ date, key: z.string().min(1).max(128) });
const query = z.strictObject({
  from: date.optional(),
  through: date.optional(),
  currencyCode: code.optional(),
  customerId: id.optional(),
  overdueAfter: cursor.optional(),
  upcomingAfter: cursor.optional(),
});
const PAGE = 25;
const compare = (a: ReportCursor, b: ReportCursor) =>
  a.date < b.date
    ? -1
    : a.date > b.date
      ? 1
      : a.key < b.key
        ? -1
        : a.key > b.key
          ? 1
          : 0;

// Bounded retained detail rows; counts and totals are never limited to the page.
function detailPage(after: ReportCursor | undefined) {
  const rows: { cursor: ReportCursor; item: ObligationReportRow }[] = [];
  let count = 0;
  return {
    add(item: ObligationReportRow, date: string) {
      count++;
      const position = { date, key: item.key };
      if (after && compare(position, after) <= 0) return;
      if (rows.length > PAGE && compare(position, rows.at(-1)!.cursor) >= 0)
        return;
      rows.push({ cursor: position, item });
      rows.sort((a, b) => compare(a.cursor, b.cursor));
      if (rows.length > PAGE + 1) rows.pop();
    },
    result() {
      const more = rows.length > PAGE;
      const page = rows.slice(0, PAGE);
      return {
        items: page.map((row) => row.item),
        count,
        next: more ? page.at(-1)?.cursor : undefined,
      };
    },
  };
}

export function connectReporting(ops: Operations): ReportingLedger {
  const { db } = ops;
  return {
    report: (scope, raw = {}) =>
      ops.read(scope, stores, async (businessId, { business, settings }) => {
        const filters = decode(query, raw, 'report filters');
        const today = ops.today(business.timezone);
        const from = filters.from ?? today.slice(0, 7) + '-01';
        const through = filters.through ?? lastDayOfMonth(today);
        if (from > through) failure('validation', 'report date range');
        const dates = reportDates(today, from, through);
        const cutoff = dates.balanceDate;
        const inRange = (date: string) => date >= from && date <= through;
        const matches = (row: {
          customerId: string;
          currency: { code: string };
        }) =>
          (!filters.customerId || row.customerId === filters.customerId) &&
          (!filters.currencyCode || row.currency.code === filters.currencyCode);
        const customer = filters.customerId
          ? await db.getOwned('customers', filters.customerId, businessId)
          : undefined;
        const names = new Map<string, string>();
        async function name(customerId: string) {
          const known = names.get(customerId);
          if (known !== undefined) return known;
          const value = (await db.getOwned('customers', customerId, businessId))
            .name;
          names.set(customerId, value);
          return value;
        }
        const totals = reportTotals();
        const overdue = detailPage(filters.overdueAfter);
        const upcoming = detailPage(filters.upcomingAfter);
        let projectedCurrentCount = 0;

        // Historic allocations cannot be reconstructed from the live pointer:
        // original and compensating records retain their accounting dates.
        async function settlement(
          row: Row<'invoices'> | Row<'billing_periods'>,
          kind: 'invoice' | 'period',
        ) {
          let atCutoff: string | undefined;
          let atToday: string | undefined;
          const expected = 'total' in row ? row.total : row.amount;
          let position = '';
          for (;;) {
            const batch = await db
              .rows('payment_allocations')
              .where('[targetKind+targetId]')
              .equals([kind, row.id])
              .filter((a) => a.id > position)
              .limit(64)
              .toArray();
            for (const raw of batch) {
              const a = db.owned('payment_allocations', raw, businessId);
              if (a.reversedAllocationId) continue;
              const payment = await db.getOwned(
                'payments',
                a.paymentId,
                businessId,
              );
              const inputs = checkReceiptInputs(payment);
              const snapshot = inputs.allocations.find(
                (entry) => entry.id === a.id,
              );
              if (
                payment.kind !== 'allocated' ||
                payment.customerId !== row.customerId ||
                a.amount !== expected ||
                !snapshot ||
                snapshot.targetKind !== kind ||
                snapshot.targetId !== row.id ||
                snapshot.amount !== a.amount
              )
                failure('corrupt_record', 'report allocation relationship');
              equal(a.currency, row.currency, 'report allocation currency');
              equal(payment.currency, row.currency, 'report payment currency');
              const reversal = await findReversal(db, payment);
              const reversedRaw = await db
                .rows('payment_allocations')
                .where('reversedAllocationId')
                .equals(a.id)
                .first();
              if (Boolean(reversal) !== Boolean(reversedRaw))
                failure('corrupt_record', 'report reversal allocation');
              if (reversedRaw) {
                const reverse = db.owned(
                  'payment_allocations',
                  reversedRaw,
                  businessId,
                );
                if (
                  reverse.paymentId !== reversal?.id ||
                  reverse.targetKind !== kind ||
                  reverse.targetId !== row.id ||
                  reverse.amount !== '-' + a.amount
                )
                  failure('corrupt_record', 'report reversal relationship');
                equal(
                  reverse.currency,
                  row.currency,
                  'report reversal currency',
                );
              }
              if (
                settlementAtCutoff(
                  payment.effectiveDate,
                  reversal?.effectiveDate,
                  cutoff,
                )
              ) {
                // Backdated replacement payments can overlap an earlier reversal date.
                // Any unreversed whole allocation at cutoff settles this obligation.
                atCutoff = a.id;
              }
              if (
                settlementAtCutoff(
                  payment.effectiveDate,
                  reversal?.effectiveDate,
                  today,
                )
              ) {
                if (atToday)
                  failure('corrupt_record', 'overlapping current settlement');
                atToday = a.id;
              }
            }
            if (batch.length < 64) break;
            position = batch.at(-1)!.id;
          }
          return { atCutoff, atToday };
        }

        // Face-value invoices are a separate metric from underlying obligations.
        // Number reservation and drafts never post.
        let invoiceOffset = 0;
        for (;;) {
          const batch = await db
            .rows('invoices')
            .where('[businessId+issueDate]')
            .between(
              [businessId, Dexie.minKey],
              [businessId, through],
              true,
              true,
            )
            .offset(invoiceOffset)
            .limit(64)
            .toArray();
          // Overlap independent IndexedDB reads within the bounded page.
          // Validate each obligation and accumulate in the original index order.
          const validated = await Promise.all(
            batch.map(async (raw) => {
              const row = db.owned('invoices', raw, businessId);
              if (!matches(row)) return;
              const invoiced =
                inRange(row.issueDate) && issuedAtCutoff(row, through);
              const owes =
                row.origin.kind !== 'recurring' && issuedAtCutoff(row, cutoff);
              if (!invoiced && !owes) return;
              const currency = currencyOf(row);
              const doc = await invoiceDocument(db, row);
              if (!owes) return { row, invoiced, currency, doc };
              const obligation = await invoiceObligation(db, row);
              const paid = await settlement(row, 'invoice');
              const balance = balanceAtCutoff(
                obligation,
                cutoff,
                paid.atCutoff,
                row.effectiveDate,
              );
              return { row, invoiced, currency, doc, balance };
            }),
          );
          for (const result of validated) {
            if (!result) continue;
            const { row, invoiced, currency, doc, balance } = result;
            if (invoiced) totals.add('invoiced', currency, row.total);
            if (!balance) continue;
            totals.add('outstanding', currency, balance.outstanding);
            totals.add('overdue', currency, balance.overdue);
            if (balance.overdue !== aggregateMoney(currency, []).amount)
              overdue.add(
                {
                  key: 'invoice:' + row.id,
                  kind: 'invoice',
                  customerId: row.customerId,
                  customerName: row.payload!.customer.name,
                  description: doc.identifier!,
                  currency,
                  amount: balance.overdue,
                  dueDate: row.dueDate!,
                  invoiceId: row.id,
                  state: 'overdue',
                },
                row.dueDate!,
              );
          }
          if (batch.length < 64) break;
          invoiceOffset += batch.length;
        }

        // Confirmed cash and compensating payments are signed and independently dated.
        let paymentOffset = 0;
        for (;;) {
          const batch = await db
            .rows('payments')
            .where('[businessId+currency.code+effectiveDate]')
            .between(
              [
                businessId,
                filters.currencyCode ?? Dexie.minKey,
                filters.currencyCode ? from : Dexie.minKey,
              ],
              [
                businessId,
                filters.currencyCode ?? Dexie.maxKey,
                filters.currencyCode ? through : Dexie.maxKey,
              ],
              true,
              true,
            )
            .offset(paymentOffset)
            .limit(64)
            .toArray();
          for (const raw of batch) {
            const row = db.owned('payments', raw, businessId);
            if (!matches(row) || !inRange(row.effectiveDate)) continue;
            if (row.kind === 'reversal') {
              const original = await db.getOwned(
                'payments',
                row.reversesPaymentId!,
                businessId,
              );
              if (
                original.kind === 'reversal' ||
                (await findReversal(db, original))?.id !== row.id
              )
                failure('corrupt_record', 'report cash reversal');
            } else checkReceiptInputs(row);
            totals.add('netPayments', currencyOf(row), row.amount);
          }
          if (batch.length < 64) break;
          paymentOffset += batch.length;
        }

        // Materialised periods, including prepaid future periods, are authoritative.
        // Project missing eligible starts read-only, including any reconciliation gap.
        let planOffset = 0;
        for (;;) {
          const plans = await db
            .rows('recurring_plans')
            .where('[businessId+state]')
            .between(
              [businessId, Dexie.minKey],
              [businessId, Dexie.maxKey],
              true,
              true,
            )
            .offset(planOffset)
            .limit(32)
            .toArray();
          for (const raw of plans) {
            const plan = db.owned('recurring_plans', raw, businessId);
            if (
              !matches({
                customerId: plan.customerId,
                currency: plan.schedule.currency,
              })
            )
              continue;
            const schedule = scheduleOf(plan);
            const currency = readFrozenCurrency(schedule.currency);
            const customerName = await name(plan.customerId);
            const horizon = through > today ? through : today;
            const materialised = new Set<number>();
            async function period(
              row: {
                id: string;
                index: number;
                start: string;
                endExclusive: string;
                dueDate: string;
                amount: string;
                description: string;
                state: 'open' | 'cancelled';
                effectiveDate?: string;
                invoiceId?: string;
              },
              paid: { atCutoff?: string; atToday?: string },
              projected: boolean,
            ) {
              const obligation: PeriodObligation = {
                id: row.id,
                kind: 'period',
                businessId,
                customerId: plan.customerId,
                currency,
                planId: plan.id,
                start: row.start,
                dueDate: row.dueDate,
                amount: row.amount,
                state: row.state,
              };
              const balance = balanceAtCutoff(
                obligation,
                cutoff,
                paid.atCutoff,
                row.effectiveDate,
              );
              if (row.start <= cutoff) {
                totals.add('outstanding', currency, balance.outstanding);
                totals.add('overdue', currency, balance.overdue);
              }
              const common = {
                key: 'period:' + plan.id + ':' + row.index,
                kind: 'period' as const,
                customerId: plan.customerId,
                customerName,
                description: row.description,
                currency,
                amount: row.amount,
                start: row.start,
                endExclusive: row.endExclusive,
                dueDate: row.dueDate,
                planId: plan.id,
                invoiceId: row.invoiceId,
                projected,
              };
              if (balance.overdue !== aggregateMoney(currency, []).amount)
                overdue.add(
                  { ...common, state: 'overdue', amount: balance.overdue },
                  row.dueDate,
                );
              if (row.state === 'cancelled') return;
              const starts = row.start > today && inRange(row.start);
              const due =
                !paid.atToday && row.dueDate >= today && inRange(row.dueDate);
              if (starts || due)
                upcoming.add(
                  {
                    ...common,
                    state: paid.atToday
                      ? 'prepaid'
                      : row.start > today
                        ? 'upcoming'
                        : 'open',
                  },
                  starts ? row.start : row.dueDate,
                );
            }
            let lastIndex = -1;
            for (;;) {
              const batch = await db
                .rows('billing_periods')
                .where('[planId+index]')
                .between(
                  [plan.id, lastIndex],
                  [plan.id, Dexie.maxKey],
                  false,
                  true,
                )
                .limit(64)
                .toArray();
              for (const raw of batch) {
                const row = db.owned('billing_periods', raw, businessId);
                materialised.add(row.index);
                if (row.start > horizon) continue;
                await periodObligation(db, row);
                await period(row, await settlement(row, 'period'), false);
              }
              if (batch.length < 64) break;
              lastIndex = batch.at(-1)!.index;
            }
            let index = plan.nextIndex;
            // Bounded pages on the existing calendar grid; no persistence or number claims.
            while (true) {
              const batch = recurringBatch(schedule, horizon, index);
              for (const p of batch.periods) {
                if (materialised.has(p.index)) continue;
                if (p.start <= today) projectedCurrentCount++;
                await period(
                  { ...p, id: plan.id + ':' + p.index, state: 'open' },
                  {},
                  true,
                );
              }
              if (batch.nextIndex === null) break;
              index = batch.nextIndex;
            }
          }
          if (plans.length < 32) break;
          planOffset += plans.length;
        }

        // Resolve financial activity by the event's immutable subject, not by
        // effective date or today's currently selected invoice/payment state.
        const activity: ActivityRow[] = [];
        const localDay = new Intl.DateTimeFormat('en-CA', {
          timeZone: business.timezone,
          calendar: 'gregory',
          numberingSystem: 'latn',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        });
        function dateOf(timestamp: string) {
          const parts = localDay.formatToParts(new Date(timestamp));
          const part = (type: string) =>
            parts.find((p) => p.type === type)?.value ?? '';
          return (
            part('year').padStart(4, '0') +
            '-' +
            part('month') +
            '-' +
            part('day')
          );
        }
        async function activityFor(
          event: Row<'audit_events'>,
        ): Promise<Omit<ActivityRow, 'id' | 'timestamp' | 'date'> | undefined> {
          if (event.phase === 'confirm' || event.phase === 'reverse') {
            const row = await db.getOwned(
              'payments',
              event.subjectId,
              businessId,
            );
            if (!matches(row)) return;
            const original =
              row.kind === 'reversal'
                ? await db.getOwned(
                    'payments',
                    row.reversesPaymentId!,
                    businessId,
                  )
                : row;
            return {
              label:
                row.kind === 'reversal'
                  ? 'Payment reversed'
                  : 'Payment confirmed',
              customerName: checkReceiptInputs(original).customer.name,
              currency: row.currency,
              amount: row.amount,
              target: { kind: 'payment', id: original.id },
            };
          }
          if (event.phase === 'finalise') {
            const doc = await db.getOwned(
              'documents',
              event.subjectId,
              businessId,
            );
            if (doc.kind === 'invoice') {
              const row = await db.getOwned(
                'invoices',
                doc.ownerId!,
                businessId,
              );
              if (!matches(row)) return;
              return {
                label: 'Invoice issued',
                customerName: row.payload!.customer.name,
                currency: row.currency,
                amount: row.total,
                target: { kind: 'invoice', id: row.id },
              };
            }
            if (doc.kind === 'receipt') {
              const row = await db.getOwned(
                'receipts',
                doc.ownerId!,
                businessId,
              );
              if (!matches(row)) return;
              return {
                label: 'Receipt issued',
                customerName: row.payload.customer.name,
                currency: row.currency,
                amount: row.payload.amount,
                target: { kind: 'payment', id: row.paymentId },
              };
            }
          }
          if (
            event.phase === 'cancelInvoice' ||
            event.phase === 'voidInvoice'
          ) {
            const row = await db.getOwned(
              'invoices',
              event.subjectId,
              businessId,
            );
            if (!matches(row)) return;
            return {
              label:
                event.phase === 'cancelInvoice'
                  ? 'Invoice cancelled'
                  : 'Invoice reservation voided',
              customerName: row.payload!.customer.name,
              currency: row.currency,
              amount: row.total,
              target: { kind: 'invoice', id: row.id },
            };
          }
          if (event.phase === 'cancelPeriod') {
            const row = await db.getOwned(
              'billing_periods',
              event.subjectId,
              businessId,
            );
            if (!matches(row)) return;
            return {
              label: 'Billing period cancelled',
              customerName: await name(row.customerId),
              currency: row.currency,
              amount: row.amount,
              target: { kind: 'plan', id: row.planId },
            };
          }
          if (
            ['plan', 'planState', 'planPrice', 'reconcile'].includes(
              event.phase,
            )
          ) {
            const row = await db.getOwned(
              'recurring_plans',
              event.subjectId,
              businessId,
            );
            if (
              !matches({
                customerId: row.customerId,
                currency: row.schedule.currency,
              })
            )
              return;
            return {
              label:
                event.phase === 'plan'
                  ? 'Billing plan created'
                  : event.phase === 'planState'
                    ? 'Plan state changed'
                    : event.phase === 'planPrice'
                      ? 'Future price changed'
                      : 'Billing periods reconciled',
              customerName: await name(row.customerId),
              currency: row.schedule.currency,
              target: { kind: 'plan', id: row.id },
            };
          }
        }
        let offset = 0;
        while (activity.length < 20) {
          const batch = await db
            .rows('audit_events')
            .where('[businessId+timestamp]')
            .between(
              [businessId, Dexie.minKey],
              [businessId, Dexie.maxKey],
              true,
              true,
            )
            .reverse()
            .offset(offset)
            .limit(64)
            .toArray();
          for (const raw of batch) {
            const event = db.owned('audit_events', raw, businessId);
            const date = dateOf(event.timestamp);
            if (date < from) break;
            if (!inRange(date)) continue;
            const item = await activityFor(event);
            if (item)
              activity.push({
                ...item,
                id: event.id,
                timestamp: event.timestamp,
                date,
              });
            if (activity.length >= 20) break;
          }
          if (batch.length < 64 || dateOf(batch.at(-1)!.timestamp) < from)
            break;
          offset += batch.length;
        }
        if (!totals.result().length)
          totals.include(
            getCurrency(filters.currencyCode ?? settings.currencyCode),
          );
        return {
          generation: settings.generation,
          ledgerRevision: settings.ledgerRevision,
          ...dates,
          customerName: customer?.name,
          currencies: totals.result(),
          overdue: overdue.result(),
          upcoming: upcoming.result(),
          activity,
          projectedCurrentCount,
        };
      }),
  };
}
