import { z } from 'zod';
import { civilDate, MAX_CIVIL_DAY_OFFSET } from '../../domain/civil-date';
import { getCurrency, readFrozenCurrency } from '../../domain/currency';
import { MAX_INVOICE_LINES } from '../../domain/invoice';
import {
  canonicalEditable,
  editableDecimal,
  MAX_POSTED_INPUT_LENGTH,
  postedAmount,
} from '../../domain/money';
import { MAX_RECURRING_PERIODS } from '../../domain/recurring';

const accepts = (check: () => unknown) => {
  try {
    check();
    return true;
  } catch {
    return false;
  }
};
export const id = z.uuid();
export const revision = z.int().nonnegative();
export const positive = z.int().positive();
export const year = z.int().min(1).max(9999);
export const instant = z.iso.datetime({ precision: 3 });
export const date = z
  .string()
  .refine((value) => accepts(() => civilDate(value)));
export const text = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => value.trim().length > 0);
const name = z
  .string()
  .min(1)
  .max(65536)
  .refine((value) => value.trim().length > 0);
const optText = text.optional();
export const hash = z
  .string()
  .length(64)
  .regex(/^[a-f0-9]{64}$/);
export const code = z
  .string()
  .length(3)
  .regex(/^[A-Z]{3}$/);
export const supported = code.refine((value) =>
  accepts(() => getCurrency(value)),
);
export const currency = z.strictObject({ code, scale: z.int().min(0).max(4) });
export const decimal = z
  .string()
  .max(MAX_POSTED_INPUT_LENGTH)
  .regex(/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?![\s\S])/);
export const editable = decimal.refine((value) =>
  accepts(() => canonicalEditable(value)),
);
export const quantity = editable.refine((value) =>
  accepts(() => editableDecimal(value, 'positive', 'quantity')),
);
export const rate = editable.refine((value) =>
  accepts(() => editableDecimal(value, 'nonnegative', 'rate')),
);
export const cadence = z.enum(['weekly', 'monthly', 'quarterly', 'annual']);
export const stage = z.enum(['deposit', 'final']);
export const planState = z.enum(['active', 'paused', 'cancelled']);
export const targetKind = z.enum(['invoice', 'period']);
export const numberedKind = z.enum(['invoice', 'receipt']);
export const invoiceState = z.enum([
  'draft',
  'pending_pdf',
  'issued',
  'cancelled',
  'void',
]);
export const receiptState = z.enum(['pending_pdf', 'issued', 'void']);
export const index = z.int().min(0).max(MAX_RECURRING_PERIODS);
export const termDays = z.int().min(0).max(MAX_CIVIL_DAY_OFFSET);
export const locale = z
  .string()
  .min(2)
  .max(128)
  .refine((value) => accepts(() => new Intl.Locale(value)));
const timezone = z
  .string()
  .min(1)
  .max(128)
  .refine(
    (value) =>
      /^[A-Za-z]/.test(value) &&
      accepts(() => new Intl.DateTimeFormat('en', { timeZone: value })),
  );
export const profile = z.strictObject({
  name,
  email: optText,
  phone: optText,
  address: optText,
});
export const businessProfile = profile.extend({
  timezone,
  descriptor: optText,
  banking: optText,
});
export const preferences = z.strictObject({
  currencyCode: supported,
  locale,
  termDays,
  appearance: z.enum(['system', 'light', 'dark']),
  notes: optText,
  termsLine: optText,
  footer: optText,
});
export const due = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('end_of_period') }),
  z.strictObject({ kind: z.literal('fixed_day'), day: z.int().min(1).max(31) }),
]);
export const terms = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('calendar_days'),
    days: termDays.optional(),
  }),
  z.strictObject({ kind: z.literal('explicit'), dueDate: date }),
]);
export const discount = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('none') }),
  z.strictObject({ kind: z.literal('fixed'), amount: rate }),
  z.strictObject({ kind: z.literal('percentage'), amount: rate }),
]);
export const origin = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['standard', 'ad_hoc']) }),
  z.strictObject({ kind: stage, projectId: id }),
  z.strictObject({
    kind: z.literal('recurring'),
    planId: id,
    periodIndex: index,
  }),
]);
export const line = z.strictObject({
  description: text,
  quantity,
  unitRate: rate,
  serviceId: id.optional(),
});
const frozenLine = line.extend({ unitRate: decimal, total: decimal });
const calc = z.strictObject({
  subtotal: decimal,
  discount: decimal,
  total: decimal,
});
const parties = z.strictObject({
  issuer: businessProfile.extend({ id, logoId: id.optional() }),
  customer: profile.extend({ id }),
  locale,
  footer: optText,
});
const frozenPeriod = z.strictObject({
  id,
  planId: id,
  cadence,
  index,
  start: date,
  endExclusive: date,
  dueDate: date,
  description: text,
  priceEffectiveFrom: date,
  amount: decimal,
});
const stageTerms = z.strictObject({
  currency,
  agreedTotal: decimal,
  depositPercent: editable,
  deposit: decimal,
  final: decimal,
});
const frozenStage = stageTerms.omit({ currency: true }).extend({
  projectId: id,
  stage,
  description: text,
  depositInvoiceId: id.optional(),
  depositIdentifier: text.optional(),
});
export const invoiceReview = z.strictObject({
  content: parties.extend({ notes: optText }).optional(),
  issueDate: date,
  dueDate: date,
  terms: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('calendar_days'), days: termDays }),
    z.strictObject({ kind: z.literal('explicit'), dueDate: date }),
    z.strictObject({ kind: z.literal('recurring'), periodDueDate: date }),
  ]),
  currency,
  ...calc.shape,
  lines: z.array(frozenLine).min(1).max(MAX_INVOICE_LINES),
  termsLine: optText,
  stage: frozenStage.optional(),
  period: frozenPeriod.omit({ id: true }).optional(),
  applied: decimal.optional(),
  stillDue: decimal.optional(),
  revisions: z.strictObject({
    settings: revision.optional(),
    project: revision.optional(),
    plan: revision.optional(),
    period: z.strictObject({ id, revision }).optional(),
  }),
});
const version = {
  version: z.literal(1),
  renderer: z.literal('a4-monochrome-v1'),
};
const invoicePayload = parties.extend({
  ...version,
  identifier: text,
  issueDate: date,
  dueDate: date,
  currency,
  ...calc.shape,
  lines: z.array(frozenLine).min(1).max(MAX_INVOICE_LINES),
  notes: optText,
  termsLine: optText,
  period: frozenPeriod.optional(),
  stage: frozenStage.optional(),
  applied: decimal.optional(),
  stillDue: decimal.optional(),
});
const receiptInputs = parties.extend({
  version: version.version,
  currency,
  amount: decimal,
  receivedDate: date,
  method: text,
  reference: optText,
  purpose: optText,
  allocations: z
    .array(
      z.strictObject({
        id,
        targetKind,
        targetId: id,
        amount: decimal,
        identifier: optText,
        period: frozenPeriod.optional(),
        stage: frozenStage.optional(),
        invoiceOrigin: z
          .enum(['standard', 'ad_hoc', 'deposit', 'final'])
          .optional(),
        remainingProjectBalance: decimal.optional(),
      }),
    )
    .max(MAX_RECURRING_PERIODS),
});
const receiptPayload = receiptInputs.extend({
  ...version,
  identifier: text,
  receiptDate: date,
});
const base = { id, v: z.literal(1) };
const scoped = { ...base, businessId: id };
const edit = { revision, createdAt: instant, updatedAt: instant };
const archive = { archivedAt: instant.optional() };
const correction = { reason: optText, effectiveDate: date.optional() };
const schedule = z.strictObject({
  businessId: id,
  customerId: id,
  planId: id,
  description: text,
  currency,
  start: date,
  end: date.optional(),
  cadence,
  due,
  prices: z
    .array(z.strictObject({ effectiveFrom: date, amount: decimal }))
    .min(1)
    .max(MAX_RECURRING_PERIODS + 1),
  lifecycle: z
    .array(z.strictObject({ effectiveFrom: date, state: planState }))
    .max(MAX_CIVIL_DAY_OFFSET),
});
const canonical = (
  value: string,
  c: z.infer<typeof currency>,
  sign: 'signed' | 'positive' | 'nonnegative',
) =>
  accepts(() => {
    if (postedAmount(value, readFrozenCurrency(c), sign) !== value)
      throw new Error();
  });

const phases = [
  'bootstrap',
  'restore',
  'recoverNumbering',
  'legacyImport',
  'business',
  'settings',
  'logo',
  'removeLogo',
  'appearance',
  'customer',
  'service',
  'archiveCustomer',
  'archiveService',
  'draft',
  'duplicate',
  'project',
  'editProject',
  'cancelProject',
  'stageDraft',
  'periodDraft',
  'plan',
  'reconcile',
  'planState',
  'planPrice',
  'floor',
  'reserveInvoice',
  'reserveReceipt',
  'finalise',
  'voidInvoice',
  'cancelInvoice',
  'cancelPeriod',
  'confirm',
  'reverse',
] as const;
const phase = z.enum(phases);
const outcome = z.strictObject({
  id,
  documentId: id.optional(),
  more: z.boolean().optional(),
  relatedIds: z.array(id).max(MAX_RECURRING_PERIODS).optional(),
});
export const schemas = {
  businesses: businessProfile
    .extend({
      ...base,
      ...edit,
      ...archive,
      logoId: id.optional(),
      activeKey: z.literal('active').optional(),
    })
    .refine((row) => (row.activeKey === 'active') !== Boolean(row.archivedAt)),
  customers: profile.extend({
    ...scoped,
    ...edit,
    ...archive,
    searchName: z.string().min(1).max(1179648),
    visibility: z.enum(['active', 'archived']).optional(),
  }),
  services: z.strictObject({
    ...scoped,
    ...edit,
    ...archive,
    name,
    searchName: z.string().min(1).max(1179648).optional(),
    visibility: z.enum(['active', 'archived']).optional(),
    description: text,
    unitRate: rate,
    currencyCode: code,
  }),
  projects: z
    .strictObject({
      ...scoped,
      ...edit,
      customerId: id,
      description: text,
      terms: stageTerms,
      state: z.enum(['draft', 'active', 'cancelled']),
      firstReservedAt: instant.optional(),
      depositInvoiceId: id.optional(),
      finalInvoiceId: id.optional(),
      ...correction,
    })
    .refine(
      (row) =>
        (row.state !== 'active' || !!row.firstReservedAt) &&
        (row.state !== 'draft' ||
          !(
            row.firstReservedAt ||
            row.depositInvoiceId ||
            row.finalInvoiceId
          )) &&
        (row.state !== 'cancelled' ||
          (!!row.reason &&
            !!row.effectiveDate &&
            !row.depositInvoiceId &&
            !row.finalInvoiceId)),
    ),
  recurring_plans: z
    .strictObject({
      ...scoped,
      ...edit,
      customerId: id,
      state: planState,
      schedule,
      nextIndex: z
        .int()
        .min(0)
        .max(MAX_RECURRING_PERIODS + 1),
    })
    .refine(
      (row) =>
        row.id === row.schedule.planId &&
        row.businessId === row.schedule.businessId &&
        row.customerId === row.schedule.customerId &&
        row.state === (row.schedule.lifecycle.at(-1)?.state ?? 'active'),
    ),
  billing_periods: frozenPeriod
    .extend({
      ...scoped,
      ...edit,
      customerId: id,
      currency,
      state: z.enum(['open', 'cancelled']),
      activeAllocationId: id.optional(),
      invoiceId: id.optional(),
      ...correction,
    })
    .refine(
      (row) =>
        row.start < row.endExclusive &&
        row.dueDate >= row.start &&
        row.dueDate < row.endExclusive &&
        canonical(row.amount, row.currency, 'positive') &&
        (row.state === 'open'
          ? !row.reason && !row.effectiveDate
          : !!row.reason &&
            !!row.effectiveDate &&
            !row.invoiceId &&
            !row.activeAllocationId),
    ),
  invoices: z
    .strictObject({
      ...scoped,
      ...edit,
      customerId: id,
      origin,
      currency,
      state: invoiceState,
      issueDate: date,
      dueDate: date.optional(),
      terms: terms.optional(),
      discountRule: discount,
      notes: optText,
      ...calc.shape,
      documentId: id.optional(),
      payload: invoicePayload.optional(),
      activeAllocationId: id.optional(),
      projectId: id.optional(),
      stage: stage.optional(),
      periodId: id.optional(),
      liveKey: z.string().max(100).optional(),
      duplicatedFromId: id.optional(),
      ...correction,
    })
    .refine((row) => {
      const numbered = row.state !== 'draft';
      const linked = row.state === 'pending_pdf' || row.state === 'issued';
      const staged =
        row.origin.kind === 'deposit' || row.origin.kind === 'final'
          ? row.origin
          : undefined;
      const recurring = row.origin.kind === 'recurring';
      const liveKey =
        linked && staged
          ? `stage:${staged.projectId}:${staged.kind}`
          : linked && recurring
            ? `period:${row.periodId}`
            : undefined;
      const terminated = row.state === 'void' || row.state === 'cancelled';
      return (
        row.projectId === staged?.projectId &&
        row.stage === staged?.kind &&
        Boolean(row.periodId) === (numbered && recurring) &&
        row.liveKey === liveKey &&
        (numbered
          ? !!row.documentId && !!row.payload && !!row.dueDate
          : !row.documentId && !row.payload && !row.dueDate) &&
        (!row.activeAllocationId || (row.state === 'issued' && !recurring)) &&
        (terminated
          ? !!row.reason && !!row.effectiveDate
          : !row.reason && !row.effectiveDate) &&
        [row.subtotal, row.discount, row.total].every((value) =>
          canonical(value, row.currency, 'nonnegative'),
        )
      );
    }),
  invoice_items: z.strictObject({
    ...scoped,
    invoiceId: id,
    position: z
      .int()
      .min(0)
      .max(MAX_INVOICE_LINES - 1),
    ...frozenLine.shape,
    total: decimal.optional(),
    createdAt: instant,
    updatedAt: instant,
  }),
  payments: z
    .strictObject({
      ...scoped,
      customerId: id,
      kind: z.enum(['allocated', 'standalone', 'reversal']),
      amount: decimal,
      currency,
      effectiveDate: date,
      createdAt: instant,
      operationId: id,
      requestDigest: hash,
      reference: optText,
      normalisedReference: z.string().min(1).max(32768).optional(),
      method: optText,
      purpose: optText,
      receiptInputs: receiptInputs.optional(),
      reversesPaymentId: id.optional(),
      reason: optText,
      reviewedCandidateIds: z.array(id).max(500).optional(),
    })
    .refine((row) =>
      row.kind === 'reversal'
        ? row.amount.startsWith('-') &&
          canonical(row.amount, row.currency, 'signed') &&
          !!row.reversesPaymentId &&
          !!row.reason &&
          !row.receiptInputs &&
          !row.purpose &&
          !row.reference &&
          !row.normalisedReference &&
          !row.method &&
          !row.reviewedCandidateIds
        : canonical(row.amount, row.currency, 'positive') &&
          !!row.receiptInputs &&
          !row.reversesPaymentId &&
          !row.reason &&
          !!row.method &&
          (row.kind === 'standalone'
            ? !!row.purpose && row.receiptInputs.allocations.length === 0
            : !row.purpose && row.receiptInputs.allocations.length > 0),
    ),
  payment_allocations: z
    .strictObject({
      ...scoped,
      paymentId: id,
      targetKind,
      targetId: id,
      amount: decimal,
      currency,
      createdAt: instant,
      reversedAllocationId: id.optional(),
      liveKey: z.string().max(100).optional(),
    })
    .refine((row) =>
      row.reversedAllocationId
        ? row.amount.startsWith('-') &&
          canonical(row.amount, row.currency, 'signed') &&
          !row.liveKey
        : canonical(row.amount, row.currency, 'positive') &&
          (!row.liveKey || row.liveKey === `${row.targetKind}:${row.targetId}`),
    ),
  receipts: z
    .strictObject({
      ...scoped,
      paymentId: id,
      customerId: id,
      currency,
      receiptDate: date,
      payload: receiptPayload,
      documentId: id,
      createdAt: instant,
      state: receiptState,
      issuedAt: instant.optional(),
      voidAt: instant.optional(),
      reason: optText,
    })
    .refine(
      (row) =>
        (row.state === 'issued') === Boolean(row.issuedAt) &&
        (row.state === 'void'
          ? !!row.voidAt && !!row.reason
          : !row.voidAt && !row.reason),
    ),
  documents: z
    .strictObject({
      ...scoped,
      ...edit,
      kind: z.enum(['invoice', 'receipt', 'logo']),
      state: z.enum(['pending_pdf', 'issued', 'void', 'cancelled', 'asset']),
      mime: z.enum([
        'application/pdf',
        'image/png',
        'image/jpeg',
        'image/webp',
      ]),
      ownerId: id.optional(),
      ownerKey: z.string().max(100).optional(),
      identifier: optText,
      foldedIdentifier: optText,
      year: year.optional(),
      sequence: positive.optional(),
      filename: z
        .string()
        .max(120)
        .regex(/^[a-z0-9_]+\.pdf(?![\s\S])/)
        .optional(),
      artifact: z.enum(['original', 'missing_original']).optional(),
      byteLength: positive.optional(),
      sha256: hash.optional(),
      sourceName: optText,
      payloadVersion: version.version.optional(),
      renderer: version.renderer.optional(),
      issuedAt: instant.optional(),
      voidAt: instant.optional(),
      ...correction,
    })
    .refine((row) => {
      const published = row.state === 'issued' || row.state === 'cancelled';
      const binary = row.artifact === 'original';
      if (
        binary
          ? !row.byteLength || !row.sha256
          : row.byteLength !== undefined || row.sha256 !== undefined
      )
        return false;
      if (row.kind === 'logo')
        return (
          row.state === 'asset' &&
          binary &&
          row.mime !== 'application/pdf' &&
          !!row.sourceName &&
          !(
            row.ownerId ||
            row.ownerKey ||
            row.identifier ||
            row.foldedIdentifier ||
            row.year ||
            row.sequence ||
            row.filename ||
            row.payloadVersion ||
            row.renderer ||
            row.issuedAt ||
            row.voidAt ||
            row.reason ||
            row.effectiveDate
          )
        );
      return (
        row.state !== 'asset' &&
        (row.kind !== 'receipt' || row.state !== 'cancelled') &&
        row.mime === 'application/pdf' &&
        !!row.ownerId &&
        row.ownerKey === `${row.kind}:${row.ownerId}` &&
        !!row.identifier &&
        row.foldedIdentifier === row.identifier.toLowerCase() &&
        !!row.year &&
        !!row.sequence &&
        !!row.filename &&
        row.payloadVersion === 1 &&
        !!row.renderer &&
        published === Boolean(row.issuedAt && row.artifact) &&
        (published || (!row.artifact && !row.issuedAt)) &&
        (row.state === 'void') === Boolean(row.voidAt) &&
        (row.state === 'void' || row.state === 'cancelled'
          ? !!row.reason && !!row.effectiveDate
          : !row.reason && !row.effectiveDate)
      );
    }),
  document_sequences: z
    .strictObject({
      ...scoped,
      kind: numberedKind,
      year,
      floor: positive,
      next: positive.optional(),
      exhausted: z.boolean(),
      revision,
      updatedAt: instant,
    })
    .refine((row) =>
      row.exhausted
        ? row.next === undefined
        : row.next !== undefined && row.next >= row.floor,
    ),
  audit_events: z.strictObject({
    ...scoped,
    phase,
    subjectKind: z.enum([
      'business',
      'settings',
      'logo',
      'customer',
      'service',
      'invoice',
      'project',
      'plan',
      'period',
      'sequence',
      'document',
      'receipt',
      'payment',
    ]),
    subjectId: id,
    operationId: id,
    timestamp: instant,
    effectiveDate: date,
    requestDigest: hash,
    reason: optText,
    result: outcome,
  }),
  settings: preferences.extend({
    ...scoped,
    ...edit,
    currencyCode: code,
    generation: id,
    ledgerRevision: revision,
    numberingLocked: z.boolean().optional(),
  }),
  document_blobs: z.strictObject({ ...scoped, blob: z.instanceof(Blob) }),
  operation_results: z.strictObject({
    ...scoped,
    generation: id,
    operationId: id,
    phase,
    requestDigest: hash,
    result: outcome,
  }),
};
export type Store = keyof typeof schemas;
export type Row<K extends Store> = z.infer<(typeof schemas)[K]>;
export type Audit = Row<'audit_events'>;

export const stores = {
  businesses: 'id,&activeKey',
  customers: 'id,[businessId+searchName],[businessId+updatedAt]',
  services: 'id,[businessId+name]',
  projects: 'id,[businessId+customerId],[businessId+state]',
  recurring_plans: 'id,[businessId+state],[businessId+customerId]',
  billing_periods:
    'id,&[planId+start],&[planId+index],[businessId+customerId],[businessId+currency.code+dueDate],[businessId+currency.code+start]',
  invoices:
    'id,[businessId+issueDate],[businessId+currency.code+dueDate],[businessId+customerId],[businessId+state+updatedAt],[projectId+stage],[projectId+id],periodId,&liveKey',
  invoice_items: 'id,&[invoiceId+position]',
  payments:
    'id,&[businessId+operationId],&reversesPaymentId,[businessId+currency.code+effectiveDate],[businessId+customerId],[businessId+normalisedReference],[businessId+customerId+currency.code+currency.scale+amount+effectiveDate]',
  payment_allocations:
    'id,&[paymentId+targetKind+targetId],[targetKind+targetId],&reversedAllocationId,&liveKey',
  receipts:
    'id,&paymentId,&documentId,[businessId+receiptDate],[businessId+customerId]',
  documents:
    'id,&ownerKey,&[businessId+foldedIdentifier],&[businessId+kind+year+sequence],[businessId+state],[businessId+state+id]',
  document_sequences: 'id,&[businessId+kind+year]',
  audit_events:
    'id,[businessId+timestamp],[subjectKind+subjectId+timestamp],[businessId+operationId],&[businessId+operationId+phase]',
  settings: 'id,&businessId',
  document_blobs: 'id',
  operation_results: 'id,&[businessId+operationId+phase]',
} satisfies Record<Store, string>;
