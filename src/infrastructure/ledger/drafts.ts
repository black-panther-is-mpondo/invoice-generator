import Dexie from 'dexie';
import { z } from 'zod';
import type { LedgerPort } from '../../application/ledger';
import type { ProjectLedger } from '../../application/project-workspace';
import type { RecurringLedger } from '../../application/recurring-workspace';
import { invoiceDueDate } from '../../domain/civil-date';
import { getCurrency, requireSameCurrency } from '../../domain/currency';
import {
  calculateInvoice,
  invoiceForFrozenCharge,
  MAX_INVOICE_LINES,
} from '../../domain/invoice';
import { recurringPeriod } from '../../domain/recurring';
import { calculateStages } from '../../domain/staged-project';
import {
  checkRevision,
  commandSchema,
  created,
  edited,
  expected,
  record,
  target,
} from './core';
import type { Mutation, Operations } from './core';
import { failure } from './database';
import {
  currencyOf,
  invoiceDocument,
  invoiceLines,
  projectContext,
  periodObligation,
} from './graph';
import { checkPeriod, scheduleOf, selectPeriod } from './recurrence';
import { recurringInvoiceCharge } from '../../domain/settlement';
import {
  date,
  decimal,
  discount,
  id,
  index,
  line,
  origin,
  rate,
  supported,
  terms,
  text,
} from './schema';

const valueSchema = z.strictObject({
  customerId: id,
  currencyCode: supported,
  origin,
  lines: z.array(line.extend({ id: id.optional() })).max(MAX_INVOICE_LINES),
  discount,
  issueDate: date,
  terms: terms.optional(),
  notes: text.optional(),
});
const draftStores = [
  'invoices',
  'invoice_items',
  'customers',
  'services',
  'projects',
  'recurring_plans',
  'billing_periods',
  'documents',
  'payments',
  'payment_allocations',
] as const;

export function draftOperations(
  ops: Operations,
): Pick<LedgerPort, 'createProject' | 'saveDraft' | 'duplicateDraft'> &
  Pick<ProjectLedger, 'saveStageDraft'> &
  Pick<RecurringLedger, 'savePeriodDraft'> {
  const { db } = ops;
  return {
    createProject: (input) =>
      ops.write(
        'project',
        commandSchema.extend({
          value: z.strictObject({
            customerId: id,
            description: text,
            currencyCode: supported,
            agreedTotal: decimal,
            depositPercent: rate,
          }),
        }),
        input,
        ['customers', 'projects'],
        async ({ value }, cx) => {
          await activeCustomer(value.customerId, cx);
          const identity = created(cx);
          const stages = calculateStages(
            getCurrency(value.currencyCode),
            value.agreedTotal,
            value.depositPercent,
          );
          await db.add('projects', {
            ...identity,
            customerId: value.customerId,
            description: value.description,
            terms: stages,
            state: 'draft',
          });
          return { subject: 'project', result: { id: identity.id } };
        },
      ),
    savePeriodDraft: (input) =>
      ops.write(
        'periodDraft',
        commandSchema.extend({
          planId: id,
          index,
          ...expected,
          issueDate: date,
          notes: text.optional(),
          period: record.optional(),
          record: record.optional(),
        }),
        input,
        draftStores,
        async (request, cx) => {
          const plan = await db.getOwned(
            'recurring_plans',
            request.planId,
            cx.business.id,
          );
          checkRevision(plan, request.expectedRevision);
          const period = await selectPeriod(db, plan, request.index);
          if ('state' in period) {
            if (request.period) {
              if (period.id !== request.period.id)
                failure('stale_revision', 'period identity');
              checkRevision(period, request.period.expectedRevision);
            } else if (period.revision !== 0)
              failure('stale_revision', 'period requires review');
            recurringInvoiceCharge(await periodObligation(db, period));
          } else if (request.period)
            failure('stale_revision', 'period identity');
          const before =
            request.record &&
            (await db.getOwned('invoices', request.record.id, cx.business.id));
          if (before && request.record) {
            checkRevision(before, request.record.expectedRevision);
            if (
              before.state !== 'draft' ||
              before.origin.kind !== 'recurring' ||
              before.origin.planId !== plan.id ||
              before.origin.periodIndex !== request.index
            )
              failure('invalid_state', 'period draft relationship');
          } else {
            const existing = await db
              .rows('invoices')
              .where('[businessId+customerId]')
              .equals([cx.business.id, plan.customerId])
              .filter(
                (row) =>
                  row.state === 'draft' &&
                  row.origin.kind === 'recurring' &&
                  row.origin.planId === plan.id &&
                  row.origin.periodIndex === request.index,
              )
              .first();
            if (existing) failure('conflict', 'period draft already exists');
          }
          const result = await writeDraft(
            {
              customerId: plan.customerId,
              currencyCode: plan.schedule.currency.code,
              origin: {
                kind: 'recurring',
                planId: plan.id,
                periodIndex: request.index,
              },
              lines: [],
              discount: { kind: 'none' },
              issueDate: request.issueDate,
              notes: request.notes,
            },
            cx,
            before,
            undefined,
            plan.schedule.currency,
          );
          return { subject: 'invoice', result: { id: result } };
        },
      ),
    saveStageDraft: (input) =>
      ops.write(
        'stageDraft',
        commandSchema.extend({
          projectId: id,
          stage: z.enum(['deposit', 'final']),
          ...expected,
          issueDate: date,
          terms: terms.optional(),
          notes: text.optional(),
          record: record.optional(),
        }),
        input,
        draftStores,
        async (request, cx) => {
          const project = await db.getOwned(
            'projects',
            request.projectId,
            cx.business.id,
          );
          checkRevision(project, request.expectedRevision);
          const staged = await projectContext(db, project);
          if (project.state === 'cancelled')
            failure('invalid_state', 'cancelled project');
          const live =
            request.stage === 'deposit'
              ? staged.depositInvoices[0]
              : staged.finalInvoices[0];
          if (live) failure('invalid_state', 'stage_conflict');
          if (
            request.stage === 'final' &&
            !staged.depositInvoices[0]?.settlement
          )
            failure('invalid_state', 'deposit_required');
          const before =
            request.record &&
            (await db.getOwned('invoices', request.record.id, cx.business.id));
          if (before && request.record) {
            checkRevision(before, request.record.expectedRevision);
            if (
              before.state !== 'draft' ||
              before.projectId !== project.id ||
              before.stage !== request.stage
            )
              failure('invalid_state', 'stage draft relationship');
          } else {
            const existing = await db
              .rows('invoices')
              .where('[projectId+stage]')
              .equals([project.id, request.stage])
              .filter((row) => row.state === 'draft')
              .first();
            if (existing) failure('conflict', 'stage draft already exists');
          }
          const result = await writeDraft(
            {
              customerId: project.customerId,
              currencyCode: project.terms.currency.code,
              origin: { kind: request.stage, projectId: project.id },
              lines: [],
              discount: { kind: 'none' },
              issueDate: request.issueDate,
              terms: request.terms,
              notes: request.notes,
            },
            cx,
            before,
          );
          return { subject: 'invoice', result: { id: result } };
        },
      ),
    saveDraft: (input) =>
      ops.write(
        'draft',
        commandSchema.extend({ record: record.optional(), value: valueSchema }),
        input,
        draftStores,
        async (request, cx) => {
          const before =
            request.record &&
            (await db.getOwned('invoices', request.record.id, cx.business.id));
          if (before && request.record) {
            checkRevision(before, request.record.expectedRevision);
            if (before.state !== 'draft')
              failure('invalid_state', 'numbered invoice');
          }
          const result = await writeDraft(request.value, cx, before);
          return { subject: 'invoice', result: { id: result } };
        },
      ),
    duplicateDraft: (input) =>
      ops.write(
        'duplicate',
        commandSchema.extend({ ...target, ...expected }),
        input,
        draftStores,
        async (request, cx) => {
          const source = await db.getOwned(
            'invoices',
            request.id,
            cx.business.id,
          );
          checkRevision(source, request.expectedRevision);
          if (source.state !== 'draft') await invoiceDocument(db, source);
          const { lines } = await invoiceLines(db, source);
          if (!lines.length)
            failure('invalid_state', 'source has no editable lines');
          const copy = lines.map(({ description, quantity, unitRate }) => ({
            description,
            quantity,
            unitRate,
          }));
          const result = await writeDraft(
            {
              customerId: source.customerId,
              currencyCode: source.currency.code,
              origin: { kind: 'standard' },
              lines: copy,
              discount: source.discountRule,
              issueDate: cx.today,
              terms:
                source.origin.kind === 'recurring'
                  ? undefined
                  : source.terms?.kind === 'calendar_days'
                    ? source.terms
                    : undefined,
              notes: source.notes,
            },
            cx,
            undefined,
            source.id,
            source.currency,
          );
          return { subject: 'invoice', result: { id: result } };
        },
      ),
  };

  async function activeCustomer(id: string, cx: Mutation) {
    const customer = await db.getOwned('customers', id, cx.business.id);
    if (customer.archivedAt) failure('invalid_state', 'archived customer');
    return customer;
  }

  async function writeDraft(
    value: z.infer<typeof valueSchema>,
    cx: Mutation,
    before?: Awaited<ReturnType<typeof db.getOwned<'invoices'>>>,
    duplicatedFromId?: string,
    sourceCurrency?: { code: string; scale: number },
  ) {
    await activeCustomer(value.customerId, cx);
    const currency = getCurrency(value.currencyCode);
    if (sourceCurrency)
      requireSameCurrency(currency, currencyOf({ currency: sourceCurrency }));
    const source = value.origin;
    const businessId = cx.business.id;
    const dateTerms =
      value.terms?.kind === 'calendar_days'
        ? {
            kind: 'calendar_days' as const,
            days: value.terms.days ?? cx.settings.termDays,
          }
        : (value.terms ?? {
            kind: 'calendar_days' as const,
            days: cx.settings.termDays,
          });
    let associations: { projectId?: string; stage?: 'deposit' | 'final' } = {};
    let calculation;
    if (source.kind === 'deposit' || source.kind === 'final') {
      const project = await db.getOwned(
        'projects',
        source.projectId,
        businessId,
      );
      await projectContext(db, project);
      if (
        project.customerId !== value.customerId ||
        project.state === 'cancelled'
      )
        failure('invalid_state', 'project customer or state');
      requireSameCurrency(currency, currencyOf(project.terms));
      associations = { projectId: project.id, stage: source.kind };
      calculation = invoiceForFrozenCharge({
        currency,
        amount: project.terms[source.kind],
      });
    } else if (source.kind === 'recurring') {
      const plan = await db.getOwned(
        'recurring_plans',
        source.planId,
        businessId,
      );
      if (plan.customerId !== value.customerId)
        failure('scope_mismatch', 'plan customer');
      requireSameCurrency(currency, currencyOf(plan.schedule));
      const schedule = scheduleOf(plan);
      const raw = await db
        .rows('billing_periods')
        .where('[planId+index]')
        .equals([plan.id, source.periodIndex])
        .first();
      const period = raw
        ? db.owned('billing_periods', raw, businessId)
        : recurringPeriod(schedule, source.periodIndex);
      if (!period) failure('invalid_state', 'ineligible period');
      if ('state' in period) {
        checkPeriod(period, plan, schedule);
        if (period.state !== 'open')
          failure('invalid_state', 'cancelled period');
      }
      calculation = invoiceForFrozenCharge({ currency, amount: period.amount });
    } else {
      calculation = calculateInvoice(currency, value.lines, value.discount);
    }
    const generated = source.kind !== 'standard' && source.kind !== 'ad_hoc';
    if (generated && (value.lines.length || value.discount.kind !== 'none'))
      failure('validation', 'generated invoice lines and discount');
    if (source.kind === 'recurring' && value.terms)
      failure('validation', 'recurring invoice terms');
    if (source.kind !== 'recurring') invoiceDueDate(value.issueDate, dateTerms);
    for (const item of value.lines) {
      if (!item.serviceId) continue;
      const service = await db.getOwned('services', item.serviceId, businessId);
      if (service.archivedAt || service.currencyCode !== currency.code)
        failure('invalid_state', 'service availability or currency');
    }
    const identity = before ? edited(before, cx.timestamp) : created(cx);
    const existing = new Map(
      before
        ? (await invoiceLines(db, before)).rows.map((row) => [row.id, row])
        : [],
    );
    const retained = new Set<string>();
    for (const item of value.lines) {
      if (!item.id) continue;
      if (!existing.has(item.id) || retained.has(item.id))
        failure('validation', 'invoice line identity');
      retained.add(item.id);
    }
    await db.put('invoices', {
      id: identity.id,
      v: 1,
      businessId,
      createdAt: identity.createdAt,
      updatedAt: identity.updatedAt,
      revision: identity.revision,
      customerId: value.customerId,
      currency,
      origin: source,
      issueDate: value.issueDate,
      state: 'draft',
      terms: source.kind === 'recurring' ? undefined : value.terms,
      discountRule: value.discount,
      notes: value.notes,
      subtotal: calculation.subtotal,
      discount: calculation.discount,
      total: calculation.total,
      ...associations,
      duplicatedFromId: before?.duplicatedFromId ?? duplicatedFromId,
    });
    if (before)
      await db
        .rows('invoice_items')
        .where('[invoiceId+position]')
        .between(
          [before.id, Dexie.minKey],
          [before.id, Dexie.maxKey],
          true,
          true,
        )
        .delete();
    for (const [position, { id, ...item }] of value.lines.entries()) {
      const calculated = calculation.lines[position]!;
      await db.add('invoice_items', {
        ...item,
        quantity: calculated.quantity,
        unitRate: calculated.unitRate,
        id: id ?? cx.newId(),
        v: 1,
        businessId,
        invoiceId: identity.id,
        position,
        createdAt: (id && existing.get(id)?.createdAt) || cx.timestamp,
        updatedAt: cx.timestamp,
      });
    }
    return identity.id;
  }
}
