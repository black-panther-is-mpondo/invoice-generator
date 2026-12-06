import Dexie from 'dexie';
import { z } from 'zod';
import type { FrozenPeriod, LedgerPort } from '../../application/ledger';
import {
  getCurrency,
  readFrozenCurrency,
  requireSameCurrency,
} from '../../domain/currency';
import {
  addPriceVersion,
  changePlanState,
  createRecurringSchedule,
  materialisedPeriodDefinition,
  readRecurringSchedule,
  recurringBatch,
  recurringPeriod,
} from '../../domain/recurring';
import type {
  ProjectedPeriod,
  RecurringSchedule,
} from '../../domain/recurring';
import {
  canonicalJson,
  checkRevision,
  commandSchema,
  created,
  edited,
  expected,
  target,
} from './core';
import type { Mutation, Operations } from './core';
import { failure, storedDomain } from './database';
import type { LedgerDatabase } from './database';
import {
  cadence,
  date,
  due,
  id,
  planState,
  rate,
  supported,
  text,
} from './schema';
import type { Row } from './schema';

export function scheduleOf(plan: Row<'recurring_plans'>) {
  const schedule = storedDomain(() =>
    readRecurringSchedule({
      ...plan.schedule,
      currency: readFrozenCurrency(plan.schedule.currency),
    }),
  );
  if (canonicalJson(schedule) !== canonicalJson(plan.schedule)) {
    failure('corrupt_record', 'noncanonical schedule');
  }
  if (
    plan.nextIndex > 0 &&
    !materialisedPeriodDefinition(schedule, plan.nextIndex - 1)
  ) {
    failure('corrupt_record', 'reconciliation cursor');
  }
  return schedule;
}

export function periodDetails(row: FrozenPeriod): FrozenPeriod {
  const {
    id,
    planId,
    cadence,
    index,
    start,
    endExclusive,
    dueDate,
    description,
    priceEffectiveFrom,
    amount,
  } = row;
  return {
    id,
    planId,
    cadence,
    index,
    start,
    endExclusive,
    dueDate,
    description,
    priceEffectiveFrom,
    amount,
  };
}

export function checkPeriod(
  row: Row<'billing_periods'>,
  plan: Row<'recurring_plans'>,
  schedule = scheduleOf(plan),
) {
  if (
    row.planId !== plan.id ||
    row.customerId !== plan.customerId ||
    row.cadence !== plan.schedule.cadence
  ) {
    failure('corrupt_record', 'plan period relationship');
  }
  storedDomain(() =>
    requireSameCurrency(
      readFrozenCurrency(row.currency),
      readFrozenCurrency(plan.schedule.currency),
    ),
  );
  const definition = storedDomain(() =>
    materialisedPeriodDefinition(schedule, row.index),
  );
  if (
    !definition ||
    definition.start !== row.start ||
    definition.endExclusive !== row.endExclusive ||
    definition.dueDate !== row.dueDate ||
    definition.priceEffectiveFrom !== row.priceEffectiveFrom ||
    definition.amount !== row.amount
  )
    failure('corrupt_record', 'frozen period definition');
}

export async function insertPeriod(
  db: LedgerDatabase,
  context: Mutation,
  projection: ProjectedPeriod,
) {
  const identity = created(context);
  const row: Row<'billing_periods'> = {
    ...identity,
    ...periodDetails({ ...projection, id: identity.id }),
    customerId: projection.customerId,
    currency: projection.currency,
    state: 'open',
  };
  await db.add('billing_periods', row);
  return row;
}

export async function selectPeriod(
  db: LedgerDatabase,
  plan: Row<'recurring_plans'>,
  index: number,
) {
  const schedule = scheduleOf(plan);
  const existing = await db
    .rows('billing_periods')
    .where('[planId+index]')
    .equals([plan.id, index])
    .first();
  if (existing) {
    const period = db.owned('billing_periods', existing, plan.businessId);
    checkPeriod(period, plan, schedule);
    return period;
  }
  const projection = recurringPeriod(schedule, index);
  if (!projection) failure('invalid_state', 'ineligible period');
  if (index < plan.nextIndex)
    failure('corrupt_record', 'missing reconciled period');
  return projection;
}

export async function resolvePeriod(
  db: LedgerDatabase,
  context: Mutation,
  plan: Row<'recurring_plans'>,
  index: number,
) {
  const period = await selectPeriod(db, plan, index);
  return 'state' in period ? period : insertPeriod(db, context, period);
}

function persisted(schedule: RecurringSchedule) {
  return {
    ...schedule,
    prices: [...schedule.prices],
    lifecycle: [...schedule.lifecycle],
  };
}

export function recurringOperations(
  ops: Operations,
): Pick<
  LedgerPort,
  'createPlan' | 'reconcile' | 'changePlanState' | 'changePlanPrice'
> {
  const { db } = ops;
  return {
    createPlan: (input) =>
      ops.write(
        'plan',
        commandSchema.extend({
          value: z.strictObject({
            customerId: id,
            description: text,
            currencyCode: supported,
            start: date,
            end: date.optional(),
            cadence,
            due,
            initialCharge: rate,
          }),
        }),
        input,
        ['customers', 'recurring_plans'],
        async ({ value }, cx) => {
          const customer = await db.getOwned(
            'customers',
            value.customerId,
            cx.business.id,
          );
          if (customer.archivedAt)
            failure('invalid_state', 'archived customer');
          const identity = created(cx);
          const { currencyCode, initialCharge, ...terms } = value;
          const schedule = createRecurringSchedule(
            {
              ...terms,
              planId: identity.id,
              businessId: identity.businessId,
              currency: getCurrency(currencyCode),
            },
            initialCharge,
          );
          await db.add('recurring_plans', {
            ...identity,
            customerId: customer.id,
            state: 'active',
            nextIndex: 0,
            schedule: persisted(schedule),
          });
          return { subject: 'plan', result: { id: identity.id } };
        },
      ),
    reconcile: (input) =>
      ops.write(
        'reconcile',
        commandSchema.extend({ ...target, ...expected, through: date }),
        input,
        ['recurring_plans', 'billing_periods', 'customers'],
        async (request, cx) => {
          if (request.through !== cx.today)
            failure(
              'validation',
              'reconciliation date must match business today',
            );
          const plan = await currentPlan(request, cx);
          const schedule = scheduleOf(plan);
          const page = recurringBatch(
            schedule,
            request.through,
            plan.nextIndex,
          );
          const relatedIds: string[] = [];
          for (const projected of page.periods) {
            const existing = await db
              .rows('billing_periods')
              .where('[planId+index]')
              .equals([plan.id, projected.index])
              .first();
            if (existing) {
              const row = db.owned(
                'billing_periods',
                existing,
                plan.businessId,
              );
              checkPeriod(row, plan, schedule);
            } else {
              relatedIds.push((await insertPeriod(db, cx, projected)).id);
            }
          }
          if (plan.nextIndex !== page.cursor) {
            await db.put('recurring_plans', {
              ...edited(plan, cx.timestamp),
              nextIndex: page.cursor,
            });
          }
          return {
            subject: 'plan',
            result: { id: plan.id, more: page.nextIndex !== null, relatedIds },
            unchanged: plan.nextIndex === page.cursor,
          };
        },
      ),
    changePlanState: (input) =>
      ops.write(
        'planState',
        commandSchema.extend({
          ...target,
          ...expected,
          today: date,
          state: planState,
          reason: text.optional(),
        }),
        input,
        ['recurring_plans', 'billing_periods', 'customers'],
        async (request, cx) => {
          if (request.today !== cx.today)
            failure('validation', 'business today');
          const plan = await currentPlan(request, cx);
          const schedule = scheduleOf(plan);
          if (plan.nextIndex > 0) {
            const processed = materialisedPeriodDefinition(
              schedule,
              plan.nextIndex - 1,
            );
            if (!processed) failure('corrupt_record', 'reconciliation cursor');
            if (processed.start > request.today)
              failure(
                'invalid_state',
                'business date precedes reconciliation cursor',
              );
          }
          if (
            recurringBatch(schedule, request.today, plan.nextIndex).cursor !==
            plan.nextIndex
          ) {
            failure(
              'invalid_state',
              'reconcile through business today before changing state',
            );
          }
          const changed = changePlanState(
            schedule,
            request.state,
            request.today,
          );
          await db.put('recurring_plans', {
            ...edited(plan, cx.timestamp),
            state: request.state,
            schedule: persisted(changed),
          });
          return {
            subject: 'plan',
            result: { id: plan.id },
            reason: request.reason,
          };
        },
      ),
    changePlanPrice: (input) =>
      ops.write(
        'planPrice',
        commandSchema.extend({
          ...target,
          ...expected,
          today: date,
          effectiveFrom: date,
          amount: rate,
        }),
        input,
        ['recurring_plans', 'billing_periods', 'customers'],
        async (request, cx) => {
          if (request.today !== cx.today)
            failure('validation', 'business today');
          const plan = await currentPlan(request, cx);
          const schedule = scheduleOf(plan);
          const next = schedule.prices.find(
            (price) => price.effectiveFrom > request.effectiveFrom,
          );
          const affected = await db
            .rows('billing_periods')
            .where('[planId+start]')
            .between(
              [plan.id, request.effectiveFrom],
              [plan.id, next?.effectiveFrom ?? Dexie.maxKey],
              true,
              false,
            )
            .first();
          const starts: string[] = [];
          if (affected) {
            const row = db.owned('billing_periods', affected, plan.businessId);
            checkPeriod(row, plan);
            starts.push(row.start);
          }
          const changed = addPriceVersion(
            schedule,
            { effectiveFrom: request.effectiveFrom, amount: request.amount },
            request.today,
            starts,
          );
          await db.put('recurring_plans', {
            ...edited(plan, cx.timestamp),
            schedule: persisted(changed),
          });
          return { subject: 'plan', result: { id: plan.id } };
        },
      ),
  };

  async function currentPlan(
    request: { id: string; expectedRevision: number },
    cx: Mutation,
  ) {
    const plan = await db.getOwned(
      'recurring_plans',
      request.id,
      cx.business.id,
    );
    checkRevision(plan, request.expectedRevision);
    await db.getOwned('customers', plan.customerId, cx.business.id);
    return plan;
  }
}
