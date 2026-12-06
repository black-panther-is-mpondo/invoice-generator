import Dexie from 'dexie';
import { z } from 'zod';
import { LedgerError } from '../../application/ledger';
import type { LedgerPort, ReceiptInputs } from '../../application/ledger';
import {
  getCurrency,
  readFrozenCurrency,
  requireSameCurrency,
} from '../../domain/currency';
import { assertReceiptTransition } from '../../domain/document-lifecycle';
import { postedAmount } from '../../domain/money';
import { MAX_RECURRING_PERIODS } from '../../domain/recurring';
import { reversePayment, validatePayment } from '../../domain/settlement';
import type { Obligation } from '../../domain/settlement';
import {
  checkRevision,
  commandSchema,
  created,
  edited,
  scopeSchema,
} from './core';
import type { Operations } from './core';
import { decode, failure } from './database';
import {
  checkReceiptLinks,
  findReceipt,
  findReversal,
  receiptStores,
} from './documents';
import {
  currencyOf,
  invoiceDocument,
  invoiceObligation,
  periodObligation,
  projectContext,
} from './graph';
import { parties } from './profiles';
import { periodDetails, resolvePeriod } from './recurrence';
import { code, date, decimal, id, index, revision, text } from './schema';
import type { Row } from './schema';

const duplicate = {
  customerId: id,
  currencyCode: code,
  amount: decimal,
  receivedDate: date,
  reference: text.optional(),
  frozenScale: z.int().min(0).max(4).optional(),
};
const selection = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('invoice'),
    invoiceId: id,
    amount: decimal,
    expectedRevision: revision,
  }),
  z.strictObject({
    kind: z.literal('period'),
    planId: id,
    index,
    amount: decimal,
    expectedPlanRevision: revision,
    period: z.strictObject({ id, expectedRevision: revision }).optional(),
  }),
]);
const confirmSchema = commandSchema.extend({
  ...duplicate,
  confirmed: z.literal(true),
  method: text,
  reviewedCandidateIds: z.array(id).max(500).optional(),
  allocation: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('standalone'), purpose: text }),
    z.strictObject({
      kind: z.literal('allocated'),
      targets: z.array(selection).min(1).max(MAX_RECURRING_PERIODS),
    }),
  ]),
});
const reverseSchema = commandSchema.extend({
  paymentId: id,
  today: date,
  effectiveDate: date,
  reason: text,
});
const candidateLimit = 500;

export function normaliseReference(reference?: string) {
  return reference
    ?.normalize('NFKC')
    .trim()
    .replace(/\s+/gu, ' ')
    .toLowerCase();
}

type InvoiceTarget = {
  row: Row<'invoices'>;
  obligation: Extract<Obligation, { kind: 'invoice' }>;
};
type PeriodTarget = {
  row: Row<'billing_periods'>;
  obligation: Extract<Obligation, { kind: 'period' }>;
};
type TargetRecord = InvoiceTarget | PeriodTarget;

export function payments(
  ops: Operations,
): Pick<
  LedgerPort,
  'confirmPayment' | 'reversePayment' | 'duplicateCandidates'
> {
  const { db } = ops;
  return {
    confirmPayment: (input) =>
      ops.write(
        'confirm',
        confirmSchema,
        input,
        receiptStores,
        async (request, cx) => {
          const {
            customerId,
            businessId,
            receivedDate,
            operationId,
            confirmed,
          } = request;
          const customer = await db.getOwned(
            'customers',
            customerId,
            businessId,
          );
          if (customer.archivedAt && request.allocation.kind === 'standalone')
            failure('invalid_state', 'archived customer');
          const priorKey = await db
            .rows('payments')
            .where('[businessId+operationId]')
            .equals([businessId, operationId])
            .first();
          if (priorKey)
            failure('idempotency_mismatch', 'payment operation key');
          const targets: TargetRecord[] = [];
          const selections = [];
          if (request.allocation.kind === 'allocated') {
            for (const selection of request.allocation.targets) {
              let record: TargetRecord;
              if (selection.kind === 'invoice') {
                const row = await db.getOwned(
                  'invoices',
                  selection.invoiceId,
                  businessId,
                );
                checkRevision(row, selection.expectedRevision);
                record = { row, obligation: await invoiceObligation(db, row) };
              } else {
                const plan = await db.getOwned(
                  'recurring_plans',
                  selection.planId,
                  businessId,
                );
                checkRevision(plan, selection.expectedPlanRevision);
                const row = await resolvePeriod(db, cx, plan, selection.index);
                if (selection.period) {
                  if (row.id !== selection.period.id)
                    failure('stale_revision', 'period identity');
                  checkRevision(row, selection.period.expectedRevision);
                } else if (row.revision !== 0)
                  failure('stale_revision', 'period requires review');
                record = { row, obligation: await periodObligation(db, row) };
              }
              targets.push(record);
              selections.push({
                target: record.obligation,
                targetId: record.row.id,
                targetKind: record.obligation.kind,
                amount: selection.amount,
              });
            }
          }
          const currency =
            targets[0]?.obligation.currency ??
            getCurrency(request.currencyCode);
          if (
            currency.code !== request.currencyCode ||
            (request.frozenScale !== undefined &&
              request.frozenScale !== currency.scale)
          ) {
            failure('validation', 'currency_mismatch');
          }
          const details = {
            businessId,
            customerId,
            receivedDate,
            currency,
            amount: request.amount,
            confirmed,
          };
          const validated = validatePayment(
            request.allocation.kind === 'standalone'
              ? {
                  ...details,
                  kind: 'standalone',
                  purpose: request.allocation.purpose,
                }
              : { ...details, kind: 'allocated', selections },
            cx.today,
          );
          const reference = request.reference?.trim();
          const normalisedReference = normaliseReference(reference);
          const plausible = await candidates(
            businessId,
            customerId,
            currency,
            validated.amount,
            receivedDate,
            normalisedReference,
          );
          const candidateIds = plausible.map((payment) => payment.id);
          const reviewed = [...(request.reviewedCandidateIds ?? [])].sort();
          if (
            candidateIds.length !== reviewed.length ||
            reviewed.some((id, index) => id !== candidateIds[index])
          ) {
            throw new LedgerError(
              'duplicate_payment',
              true,
              undefined,
              candidateIds,
            );
          }
          const method = request.method.trim();
          const purpose =
            validated.kind === 'standalone' ? validated.purpose : undefined;
          const identity = created(cx);
          const allocations: ReceiptInputs['allocations'][number][] = [];
          for (const [index, allocation] of validated.allocations.entries()) {
            const target = targets[index]!;
            const allocationId = cx.newId();
            const liveKey = `${allocation.targetKind}:${allocation.targetId}`;
            await db.add('payment_allocations', {
              ...allocation,
              id: allocationId,
              v: 1,
              businessId,
              paymentId: identity.id,
              currency,
              createdAt: cx.timestamp,
              liveKey,
            });
            allocations.push(
              await allocationInputs(target, allocationId, allocation.amount),
            );
            if ('origin' in target.row) {
              await db.put('invoices', {
                ...edited(target.row, cx.timestamp),
                activeAllocationId: allocationId,
              });
            } else {
              await db.put('billing_periods', {
                ...edited(target.row, cx.timestamp),
                activeAllocationId: allocationId,
              });
            }
          }
          const receiptInputs: NonNullable<Row<'payments'>['receiptInputs']> = {
            ...(await parties(db, cx, customer)),
            version: 1,
            currency,
            amount: validated.amount,
            receivedDate: validated.receivedDate,
            method,
            reference,
            purpose,
            allocations,
          };
          await db.add('payments', {
            id: identity.id,
            v: 1,
            businessId,
            customerId,
            currency,
            kind: validated.kind,
            amount: validated.amount,
            effectiveDate: validated.receivedDate,
            createdAt: cx.timestamp,
            operationId,
            requestDigest: cx.digest,
            reference,
            ...(normalisedReference ? { normalisedReference } : {}),
            method,
            purpose,
            receiptInputs,
            ...(reviewed.length ? { reviewedCandidateIds: reviewed } : {}),
          });
          return {
            subject: 'payment',
            result: { id: identity.id },
            effectiveDate: validated.receivedDate,
          };
        },
      ),
    reversePayment: (input) =>
      ops.write(
        'reverse',
        reverseSchema,
        input,
        receiptStores,
        async (request, cx) => {
          if (request.today !== cx.today)
            failure('validation', 'business today');
          const original = await db.getOwned(
            'payments',
            request.paymentId,
            cx.business.id,
          );
          if (
            original.kind === 'reversal' ||
            (await findReversal(db, original))
          )
            failure('invalid_state', 'already reversed or compensation');
          await db.getOwned('customers', original.customerId, cx.business.id);
          const originalRows = await checkReceiptLinks(db, original);
          const targets: TargetRecord[] = [];
          for (const allocation of originalRows) {
            if (allocation.targetKind === 'invoice') {
              const row = await db.getOwned(
                'invoices',
                allocation.targetId,
                cx.business.id,
              );
              targets.push({
                row,
                obligation: await invoiceObligation(db, row),
              });
            } else {
              const row = await db.getOwned(
                'billing_periods',
                allocation.targetId,
                cx.business.id,
              );
              targets.push({
                row,
                obligation: await periodObligation(db, row),
              });
            }
          }
          const linked = await findReceipt(db, original);
          const deposit = targets.find(
            (target) =>
              target.obligation.kind === 'invoice' &&
              target.obligation.origin === 'deposit',
          );
          let depositProject;
          if (deposit && 'projectId' in deposit.row && deposit.row.projectId) {
            const project = await db.getOwned(
              'projects',
              deposit.row.projectId,
              cx.business.id,
            );
            depositProject = await projectContext(db, project);
          }
          const currency = currencyOf(original);
          const details = {
            id: original.id,
            state: 'confirmed' as const,
            businessId: original.businessId,
            customerId: original.customerId,
            currency,
            amount: original.amount,
            receivedDate: original.effectiveDate,
          };
          const reversal = reversePayment(
            original.kind === 'standalone'
              ? {
                  ...details,
                  kind: 'standalone',
                  purpose: original.purpose!,
                  allocations: [],
                }
              : { ...details, kind: 'allocated', allocations: originalRows },
            targets.map((target) => target.obligation),
            {
              effectiveDate: request.effectiveDate,
              businessToday: request.today,
              reason: request.reason,
              receipt: linked?.receipt,
              depositProject,
            },
          );
          const identity = created(cx);
          await db.add('payments', {
            id: identity.id,
            v: 1,
            businessId: identity.businessId,
            customerId: reversal.customerId,
            kind: 'reversal',
            currency,
            amount: reversal.amount,
            effectiveDate: reversal.effectiveDate,
            createdAt: cx.timestamp,
            operationId: request.operationId,
            requestDigest: cx.digest,
            reversesPaymentId: original.id,
            reason: reversal.reason,
          });
          for (const [index, allocation] of reversal.allocations.entries()) {
            const old = originalRows[index]!;
            const changed = { ...old };
            delete changed.liveKey;
            await db.put('payment_allocations', changed);
            await db.add('payment_allocations', {
              ...allocation,
              id: cx.newId(),
              v: 1,
              businessId: identity.businessId,
              paymentId: identity.id,
              currency,
              createdAt: cx.timestamp,
            });
            const row = targets[index]!.row;
            if ('origin' in row) {
              const updated = edited(row, cx.timestamp);
              delete updated.activeAllocationId;
              await db.put('invoices', updated);
            } else {
              const updated = edited(row, cx.timestamp);
              delete updated.activeAllocationId;
              await db.put('billing_periods', updated);
            }
          }
          if (linked && reversal.voidPendingReceipt) {
            const { receipt, document } = linked;
            assertReceiptTransition(
              { paymentId: original.id, state: 'reversed' },
              receipt,
              'void',
            );
            await db.put('receipts', {
              ...receipt,
              state: 'void',
              voidAt: cx.timestamp,
              reason: reversal.reason,
            });
            await db.put('documents', {
              ...edited(document, cx.timestamp),
              state: 'void',
              voidAt: cx.timestamp,
              reason: reversal.reason,
              effectiveDate: reversal.effectiveDate,
            });
          }
          return {
            subject: 'payment',
            result: { id: identity.id, relatedIds: [original.id] },
            reason: reversal.reason,
            effectiveDate: reversal.effectiveDate,
          };
        },
      ),
    duplicateCandidates: async (scope, input) => {
      const { businessId } = decode(scopeSchema, scope, 'scope');
      const request = decode(
        z.strictObject(duplicate),
        input,
        'duplicate lookup',
      );
      const currency =
        request.frozenScale === undefined
          ? getCurrency(request.currencyCode)
          : readFrozenCurrency({
              code: request.currencyCode,
              scale: request.frozenScale,
            });
      return db.run(
        'r',
        ['businesses', 'settings', 'customers', 'payments'],
        async () => {
          await ops.scoped(businessId);
          await db.getOwned('customers', request.customerId, businessId);
          return candidates(
            businessId,
            request.customerId,
            currency,
            postedAmount(request.amount, currency, 'positive'),
            request.receivedDate,
            normaliseReference(request.reference),
          );
        },
      );
    },
  };

  async function candidates(
    businessId: string,
    customerId: string,
    currency: { code: string; scale: number },
    amount: string,
    receivedDate: string,
    reference?: string,
  ) {
    const same = await db
      .rows('payments')
      .where(
        '[businessId+customerId+currency.code+currency.scale+amount+effectiveDate]',
      )
      .equals([
        businessId,
        customerId,
        currency.code,
        currency.scale,
        amount,
        receivedDate,
      ])
      .limit(candidateLimit + 1)
      .toArray();
    const byReference = reference
      ? await db
          .rows('payments')
          .where('[businessId+normalisedReference]')
          .equals([businessId, reference])
          .limit(candidateLimit + 1)
          .toArray()
      : [];
    const result = new Map<string, Row<'payments'>>();
    for (const raw of [...same, ...byReference]) {
      const row = db.owned('payments', raw, businessId);
      if (row.kind === 'reversal')
        failure('corrupt_record', 'duplicate index reversal');
      if (row.normalisedReference !== normaliseReference(row.reference))
        failure('corrupt_record', 'duplicate reference');
      result.set(row.id, row);
    }
    if (result.size > candidateLimit)
      failure('conflict', 'duplicate review exceeds capacity');
    return [...result.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  async function allocationInputs(
    target: TargetRecord,
    id: string,
    amount: string,
  ): Promise<ReceiptInputs['allocations'][number]> {
    const { row, obligation } = target;
    const common = {
      id,
      targetKind: obligation.kind,
      targetId: row.id,
      amount,
    };
    if ('origin' in row) {
      const document = await invoiceDocument(db, row);
      const stage = row.payload?.stage;
      if (row.origin.kind === 'recurring')
        failure('corrupt_record', 'receipt invoice target');
      const remainingProjectBalance =
        stage &&
        (stage.stage === 'deposit'
          ? stage.final
          : postedAmount('0', currencyOf(row)));
      return {
        ...common,
        identifier: document.identifier,
        stage,
        remainingProjectBalance,
        invoiceOrigin: row.origin.kind,
      };
    }
    let identifier: string | undefined;
    if (row.invoiceId) {
      const invoice = await db.getOwned(
        'invoices',
        row.invoiceId,
        row.businessId,
      );
      identifier = (await invoiceDocument(db, invoice)).identifier;
    }
    return { ...common, identifier, period: periodDetails(row) };
  }
}

export async function allocationsFor(
  db: Operations['db'],
  payment: Row<'payments'>,
) {
  const rows = await db
    .rows('payment_allocations')
    .where('[paymentId+targetKind+targetId]')
    .between([payment.id, Dexie.minKey], [payment.id, Dexie.maxKey], true, true)
    .limit(MAX_RECURRING_PERIODS + 1)
    .toArray();
  if (rows.length > MAX_RECURRING_PERIODS)
    failure('corrupt_record', 'payment allocation limit');
  return rows.map((raw) => {
    const row = db.owned('payment_allocations', raw, payment.businessId);
    if (
      row.paymentId !== payment.id ||
      (payment.kind === 'reversal') !== Boolean(row.reversedAllocationId)
    ) {
      failure('corrupt_record', 'payment allocation relationship');
    }
    requireSameCurrency(currencyOf(payment), currencyOf(row));
    return row;
  });
}
