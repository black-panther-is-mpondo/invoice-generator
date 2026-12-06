import Dexie from 'dexie';
import { z } from 'zod';
import { LedgerError } from '../../application/ledger';
import type {
  PeriodItem,
  PlanCursor,
  PlanSummary,
  RecurringLedger,
} from '../../application/recurring-workspace';
import { MAX_SELECTED_PERIODS } from '../../application/recurring-workspace';
import { aggregateMoney, postedAmount } from '../../domain/money';
import { readFrozenCurrency } from '../../domain/currency';
import {
  materialisedPeriodDefinition,
  recurringBatch,
  MAX_RECURRING_PERIODS,
} from '../../domain/recurring';
import type { Operations } from './core';
import { decode, failure } from './database';
import { normalizedName } from './directory';
import { documents } from './documents';
import { draftOperations } from './drafts';
import { invoiceOperations } from './invoices';
import {
  invoiceDocument,
  liveAllocation,
  obligationStores,
  periodObligation,
} from './graph';
import {
  recurringOperations,
  scheduleOf,
  selectPeriod,
  checkPeriod,
} from './recurrence';
import { id, index, planState } from './schema';
import type { Row } from './schema';

const stores = [...obligationStores, 'customers'] as const;
const listQuery = z.strictObject({
  customerId: id.optional(),
  prefix: z.string().max(65536).optional(),
  after: z.strictObject({ state: planState, id }).optional(),
  limit: z.int().min(1).max(100).optional(),
});
const selected = z.array(index).min(1).max(MAX_SELECTED_PERIODS);
const PAGE = 25;

export function connectRecurring(ops: Operations): RecurringLedger {
  const { db } = ops;
  const recurrence = recurringOperations(ops);
  const owned = (rawId: string, businessId: string) =>
    db.getOwned('recurring_plans', decode(id, rawId, 'plan'), businessId);
  async function summary(plan: Row<'recurring_plans'>) {
    const customer = await db.getOwned(
      'customers',
      plan.customerId,
      plan.businessId,
    );
    const schedule = scheduleOf(plan);
    const result: PlanSummary = {
      id: plan.id,
      revision: plan.revision,
      state: plan.state,
      schedule,
      nextIndex: plan.nextIndex,
      customerName: customer.name,
    };
    return { result, customer, schedule };
  }
  async function list(
    scope: Parameters<RecurringLedger['listPlans']>[0],
    raw: Parameters<RecurringLedger['listPlans']>[1] = {},
  ) {
    return ops.read(
      scope,
      ['recurring_plans', 'customers'],
      async (businessId) => {
        const {
          customerId,
          prefix = '',
          after,
          limit = 25,
        } = decode(listQuery, raw, 'plan list');
        if (customerId) await db.getOwned('customers', customerId, businessId);
        const search = normalizedName(prefix);
        const items: PlanSummary[] = [];
        let position: PlanCursor | undefined = after;
        while (items.length <= limit) {
          const boundary = position;
          const batch = await db
            .rows('recurring_plans')
            .where('[businessId+state]')
            .between(
              [businessId, boundary?.state ?? Dexie.minKey],
              [businessId, Dexie.maxKey],
              true,
              true,
            )
            .filter(
              (row) =>
                !boundary ||
                row.state !== boundary.state ||
                row.id > boundary.id,
            )
            .limit(64)
            .toArray();
          for (const raw of batch) {
            if (customerId && raw.customerId !== customerId) continue;
            const { result } = await summary(
              db.owned('recurring_plans', raw, businessId),
            );
            if (
              ![result.schedule.description, result.customerName].some(
                (value) => normalizedName(value).startsWith(search),
              )
            )
              continue;
            items.push(result);
            if (items.length > limit) break;
          }
          if (batch.length < 64) break;
          const last = batch.at(-1)!;
          position = { state: last.state, id: last.id };
        }
        const more = items.length > limit;
        if (more) items.pop();
        const last = items.at(-1);
        return {
          items,
          next: more && last ? { state: last.state, id: last.id } : undefined,
        };
      },
    );
  }
  async function detail(
    scope: Parameters<RecurringLedger['planDetail']>[0],
    rawId: string,
  ) {
    return ops.read(
      scope,
      ['recurring_plans', 'customers'],
      async (businessId, { business, settings }) => {
        const plan = await owned(rawId, businessId);
        const { result, customer, schedule } = await summary(plan);
        const today = ops.today(business.timezone);
        return {
          ...result,
          customer,
          generation: settings.generation,
          today,
          needsReconcile:
            recurringBatch(schedule, today, plan.nextIndex).cursor !==
            plan.nextIndex,
        };
      },
    );
  }
  async function item(
    plan: Row<'recurring_plans'>,
    index: number,
    today: string,
    withDraft = true,
  ): Promise<PeriodItem> {
    const period = await selectPeriod(db, plan, index);
    const result: PeriodItem = {
      index,
      start: period.start,
      endExclusive: period.endExclusive,
      dueDate: period.dueDate,
      amount: period.amount,
      currency: readFrozenCurrency(plan.schedule.currency),
      state:
        period.start > today
          ? 'upcoming'
          : period.dueDate < today
            ? 'overdue'
            : 'open',
    };
    if ('state' in period) {
      await periodObligation(db, period);
      result.record = { id: period.id, expectedRevision: period.revision };
      if (period.state === 'cancelled') {
        result.state = 'cancelled';
        result.reason = period.reason;
      } else if (period.activeAllocationId) {
        result.state = 'paid';
        result.paymentId = (await liveAllocation(
          db,
          period,
          'period',
        ))!.paymentId;
      }
      if (period.invoiceId) {
        const invoice = await db.getOwned(
          'invoices',
          period.invoiceId,
          plan.businessId,
        );
        const doc = await invoiceDocument(db, invoice);
        if (invoice.state !== 'issued' && invoice.state !== 'pending_pdf')
          failure('corrupt_record', 'period invoice state');
        result.invoice = {
          id: invoice.id,
          identifier: doc.identifier!,
          state: invoice.state,
        };
      }
    }
    if (withDraft && !result.invoice && result.state !== 'cancelled') {
      const draft = await db
        .rows('invoices')
        .where('[businessId+customerId]')
        .equals([plan.businessId, plan.customerId])
        .filter(
          (row) =>
            row.state === 'draft' &&
            row.origin.kind === 'recurring' &&
            row.origin.planId === plan.id &&
            row.origin.periodIndex === index,
        )
        .first();
      if (draft)
        result.draftId = db.owned('invoices', draft, plan.businessId).id;
    }
    return result;
  }

  // A foreground reconciliation uses the existing bounded atomic batch operation.
  // Reread after every committed batch; a competing tab's progress is safe.
  async function reconcilePlan(
    scope: Parameters<RecurringLedger['reconcilePlan']>[0],
    id: string,
    generation: string,
    continueWork = () => true,
  ) {
    let conflicts = 0;
    while (continueWork()) {
      const current = await detail(scope, id);
      if (current.generation !== generation)
        throw new LedgerError('stale_generation');
      if (!current.needsReconcile || !continueWork()) return;
      try {
        await recurrence.reconcile({
          ...scope,
          id,
          generation,
          expectedRevision: current.revision,
          operationId: crypto.randomUUID(),
          through: current.today,
        });
        conflicts = 0;
      } catch (error) {
        if (
          error instanceof LedgerError &&
          error.code === 'stale_revision' &&
          conflicts++ < 3
        )
          continue;
        throw error;
      }
    }
  }
  return {
    createPlan: recurrence.createPlan,
    changePlanState: recurrence.changePlanState,
    changePlanPrice: recurrence.changePlanPrice,
    cancelPeriod: documents(ops).cancelPeriod,
    savePeriodDraft: draftOperations(ops).savePeriodDraft,
    invoiceDetail: invoiceOperations(ops).invoiceDetail,
    listPlans: list,
    planDetail: detail,
    reconcilePlan,
    async reconcileAll(scope, generation, continueWork = () => true) {
      let after: PlanCursor | undefined;
      // Reconciliation never changes plan state, so the list cursor remains stable.
      do {
        if (!continueWork()) return;
        const page = await list(scope, { after, limit: 25 });
        for (const plan of page.items) {
          if (!continueWork()) return;
          await reconcilePlan(scope, plan.id, generation, continueWork);
        }
        after = page.next;
      } while (after);
    },
    periodPage: (scope, rawId, fromIndex = 0) =>
      ops.read(scope, stores, async (businessId, { business }) => {
        const plan = await owned(rawId, businessId);
        const start = decode(index, fromIndex, 'period cursor');
        const schedule = scheduleOf(plan);
        const today = ops.today(business.timezone);
        const items: PeriodItem[] = [];
        let nextIndex: number | undefined;
        const lastMaterialised =
          plan.state === 'active'
            ? undefined
            : await db
                .rows('billing_periods')
                .where('[planId+index]')
                .between(
                  [plan.id, Dexie.minKey],
                  [plan.id, Dexie.maxKey],
                  true,
                  true,
                )
                .last();
        for (
          let i = start;
          i <= Math.min(start + PAGE, MAX_RECURRING_PERIODS);
          i++
        ) {
          const definition = materialisedPeriodDefinition(schedule, i);
          if (!definition) break;
          if (
            plan.state !== 'active' &&
            definition.start > today &&
            i > (lastMaterialised?.index ?? -1)
          )
            break;
          if (i === start + PAGE) {
            nextIndex = i;
            break;
          }
          const existing = await db
            .rows('billing_periods')
            .where('[planId+index]')
            .equals([plan.id, i])
            .first();
          if (existing)
            checkPeriod(
              db.owned('billing_periods', existing, businessId),
              plan,
              schedule,
            );
          // Preserve materialised periods even if a later pause removed their projected eligibility.
          if (
            existing ||
            recurringBatch(schedule, definition.start, i, 1).periods.length
          )
            items.push(await item(plan, i, today));
        }
        return { items, nextIndex };
      }),
    periodDetail: (scope, rawId, rawIndex) =>
      ops.read(scope, stores, async (businessId, { business }) => {
        const plan = await owned(rawId, businessId);
        return item(
          plan,
          decode(index, rawIndex, 'period index'),
          ops.today(business.timezone),
        );
      }),
    reviewPeriodPayment: (scope, rawId, rawIndices) =>
      ops.read(scope, stores, async (businessId, { business, settings }) => {
        const plan = await owned(rawId, businessId);
        const { customer, schedule } = await summary(plan);
        const indices = decode(selected, rawIndices, 'selected periods');
        if (new Set(indices).size !== indices.length)
          failure('validation', 'duplicate periods');
        const periods: PeriodItem[] = [];
        for (const i of [...indices].sort((a, b) => a - b)) {
          const period = await item(
            plan,
            i,
            ops.today(business.timezone),
            false,
          );
          if (
            period.state === 'paid' ||
            period.state === 'cancelled' ||
            period.invoice?.state === 'pending_pdf'
          )
            failure('invalid_state', 'period unavailable for payment');
          periods.push(period);
        }
        const currency = readFrozenCurrency(schedule.currency);
        const amount = postedAmount(
          aggregateMoney(
            currency,
            periods.map((p) => ({ currency, amount: p.amount })),
          ).amount,
          currency,
          'positive',
        );
        return {
          planId: plan.id,
          planRevision: plan.revision,
          generation: settings.generation,
          customerId: customer.id,
          customerName: customer.name,
          description: schedule.description,
          currency,
          amount,
          periods,
          targets: periods.map((p) => ({
            kind: 'period' as const,
            planId: plan.id,
            index: p.index,
            amount: p.amount,
            expectedPlanRevision: plan.revision,
            period: p.record,
          })),
        };
      }),
  };
}
