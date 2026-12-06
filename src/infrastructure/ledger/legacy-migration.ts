import { z } from 'zod';
import type { DraftOrigin, FrozenStage } from '../../application/ledger';
import {
  BACKUP_BINARY_LIMIT,
  BACKUP_RECORD_LIMIT,
} from '../../application/backup';
import { getCurrency } from '../../domain/currency';
import { calculateInvoice, invoiceForFrozenCharge } from '../../domain/invoice';
import { postedAmount } from '../../domain/money';
import { calculateStages } from '../../domain/staged-project';
import { customerSlug } from '../../domain/document-identity';
import { invoiceDueDate } from '../../domain/civil-date';
import { canonicalJson, sha256 } from './core';
import { decode, failure } from './database';
import { preparePdf } from './assets';
import {
  emptySnapshot,
  historicalSequence,
  sequenceKey,
  validateSnapshot,
} from './backup-snapshot';
import { normalizedName } from './directory';
import { normaliseReference } from './payments';
import {
  businessProfile,
  date,
  positive,
  profile,
  rate,
  quantity,
  text,
  locale,
  supported,
  schemas,
} from './schema';
import type { Row, Store } from './schema';
import type { ZodType } from 'zod';

// Matches archived Pydantic PaymentRecord / StagedProject fields.
// Original paths are never opened by the browser.
const optionalText = z.string().max(4096).nullish();
const legacyCustomer = z.strictObject({
  name: profile.shape.name,
  email: optionalText,
  phone: optionalText,
});
const legacyBusiness = z.strictObject({
  business: z.strictObject({
    name: profile.shape.name,
    logo_path: text,
    email: text,
    whatsapp: text,
  }),
  currency: supported,
  banking: z.strictObject({
    bank_name: text,
    account_holder: text,
    account_number: text,
    branch_code: text,
  }),
  defaults: z.strictObject({
    payment_terms: text,
    footer_message: optionalText,
  }),
});
const legacyInvoice = z.strictObject({
  invoice_number: text,
  issue_date: date,
  due_date: date.nullish(),
  customer: legacyCustomer,
  items: z
    .array(z.strictObject({ description: text, quantity, unit_price: rate }))
    .min(1)
    .max(1000),
  discount: z
    .strictObject({ type: z.enum(['fixed', 'percentage']), amount: rate })
    .nullish(),
  notes: optionalText,
});
const legacyPayment = z.strictObject({
  amount_received: rate,
  received_date: date,
  payment_reference: optionalText,
});
const record = z.strictObject({
  snapshot: z.strictObject({
    business: legacyBusiness,
    invoice: legacyInvoice,
    total_payable: rate,
    payment_purpose: text,
    receipt_status: z
      .enum(['PAID IN FULL', 'DEPOSIT RECEIVED'])
      .default('PAID IN FULL'),
    remaining_balance: rate.default('0.00'),
  }),
  payment: legacyPayment.nullish(),
  receipt_number: text.nullish(),
  receipt_path: optionalText,
});
const original = z.strictObject({
  sequence: positive,
  sourceName: text,
  // Explicit missing marker, never silently substitute newly rendered bytes.
  original: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('missing') }),
    z.strictObject({
      kind: z.literal('pdf'),
      base64: z.string(),
      byteLength: positive,
    }),
  ]),
});
const entry = z.strictObject({
  customerKey: text,
  record,
  invoice: original,
  receipt: original.extend({ date }).optional(),
  // Python records did not retain payment method. Use explicit unknown label,
  // not a guessed bank transfer.
  method: text.optional(),
});
const stagePayment = legacyPayment.extend({ invoice_number: text });
const project = z.strictObject({
  customerKey: text,
  currencyCode: supported,
  record: z.strictObject({
    project_id: text,
    customer_reference: text,
    customer: legacyCustomer,
    service_description: text,
    project_total: rate,
    deposit_percentage: rate,
    deposit_invoice_number: text.nullish(),
    deposit_status: z.enum(['not_invoiced', 'unpaid', 'paid']),
    deposit_payment: stagePayment.nullish(),
    final_invoice_number: text.nullish(),
    final_invoice_status: z.enum(['not_invoiced', 'unpaid', 'paid']),
    final_payment: stagePayment.nullish(),
  }),
});
const bundle = z.strictObject({
  format: z.literal('invoice-generator-legacy-migration'),
  version: z.literal(1),
  business: businessProfile,
  currencyCode: supported,
  locale,
  customers: z.array(z.strictObject({ key: text, profile })).max(10000),
  records: z.array(entry).max(10000),
  projects: z.array(project).max(10000),
});

export function isLegacyBundle(raw: unknown) {
  return Boolean(
    raw &&
    typeof raw === 'object' &&
    'format' in raw &&
    raw.format === 'invoice-generator-legacy-migration',
  );
}
const present = (value: string | null | undefined) =>
  value?.trim() || undefined;
function contact(value: z.infer<typeof legacyCustomer>) {
  return {
    name: value.name,
    email: present(value.email),
    phone: present(value.phone),
  };
}

export async function convertLegacy(
  raw: unknown,
  timestamp: string,
  newId: () => string,
  decodeBinary: (value: string, length: number) => Uint8Array<ArrayBuffer>,
) {
  const input = decode(bundle, raw, 'legacy migration bundle');
  if (!input.records.length && !input.projects.length)
    failure('validation', 'empty legacy migration');
  const snapshot = emptySnapshot();
  const businessId = newId();
  const identity = () => ({
    id: newId(),
    v: 1 as const,
    businessId,
    revision: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  const push = <K extends Store>(table: K, row: Row<K>) => {
    (snapshot[table] as Row<Store>[]).push(
      decode(schemas[table] as ZodType<Row<Store>>, row, 'legacy ' + table),
    );
  };
  push('businesses', {
    ...input.business,
    id: businessId,
    v: 1,
    activeKey: 'active',
    revision: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  push('settings', {
    ...identity(),
    generation: newId(),
    ledgerRevision: 1,
    currencyCode: input.currencyCode,
    locale: input.locale,
    termDays: 2,
    appearance: 'system',
    numberingLocked: true,
  });
  const customers = new Map<string, Row<'customers'>>();
  for (const item of input.customers) {
    if (customers.has(item.key)) failure('conflict', 'legacy customer key');
    const row = {
      ...identity(),
      ...item.profile,
      searchName: normalizedName(item.profile.name),
      visibility: 'active' as const,
    };
    push('customers', row);
    customers.set(item.key, row);
  }
  function customer(key: string) {
    const row = customers.get(key);
    if (!row) failure('validation', 'unmapped legacy customer');
    return row;
  }
  const invoices = new Map<
    string,
    { entry: z.infer<typeof entry>; id: string; documentId: string }
  >();
  for (const item of input.records) {
    const number = item.record.snapshot.invoice.invoice_number;
    if (invoices.has(number.toLowerCase()))
      failure('conflict', 'legacy duplicate invoice identifier');
    invoices.set(number.toLowerCase(), {
      entry: item,
      id: newId(),
      documentId: newId(),
    });
    customer(item.customerKey);
  }
  const projectByInvoice = new Map<
    string,
    {
      project: Row<'projects'>;
      stage: 'deposit' | 'final';
      depositNumber?: string;
    }
  >();
  const projectKeys = new Set<string>();
  for (const item of input.projects) {
    const source = item.record;
    if (projectKeys.has(source.project_id))
      failure('conflict', 'legacy project identifier');
    projectKeys.add(source.project_id);
    const client = customer(item.customerKey);
    const currency = getCurrency(item.currencyCode);
    if (currency.scale !== 2)
      failure('validation', 'legacy Python amounts use cents');
    const terms = calculateStages(
      currency,
      source.project_total,
      source.deposit_percentage,
    );
    const row: Row<'projects'> = {
      ...identity(),
      customerId: client.id,
      description: source.service_description,
      terms,
      state: 'draft',
    };
    for (const stage of ['deposit', 'final'] as const) {
      const number =
        stage === 'deposit'
          ? source.deposit_invoice_number
          : source.final_invoice_number;
      const state =
        stage === 'deposit'
          ? source.deposit_status
          : source.final_invoice_status;
      const payment =
        stage === 'deposit' ? source.deposit_payment : source.final_payment;
      if (!number) {
        if (state !== 'not_invoiced' || payment)
          failure('validation', 'legacy stage status');
        continue;
      }
      const mapped = invoices.get(number.toLowerCase());
      if (
        !mapped ||
        mapped.entry.record.snapshot.invoice.invoice_number !== number ||
        mapped.entry.customerKey !== item.customerKey ||
        mapped.entry.record.snapshot.business.currency !== item.currencyCode ||
        state === 'not_invoiced' ||
        projectByInvoice.has(number.toLowerCase())
      )
        failure('validation', 'unresolved legacy stage invoice');
      const received = mapped.entry.record.payment;
      if (
        (state === 'paid') !== Boolean(received) ||
        (state === 'paid') !== Boolean(payment)
      )
        failure('validation', 'legacy stage payment state');
      if (
        payment &&
        received &&
        (payment.invoice_number !== number ||
          postedAmount(payment.amount_received, currency) !== terms[stage] ||
          postedAmount(received.amount_received, currency) !== terms[stage] ||
          payment.received_date !== received.received_date ||
          present(payment.payment_reference) !==
            present(received.payment_reference))
      )
        failure('validation', 'legacy stage payment mismatch');
      if (stage === 'final' && source.deposit_status !== 'paid')
        failure('validation', 'legacy final lacks settled deposit');
      row.state = 'active';
      row.firstReservedAt = timestamp;
      if (stage === 'deposit') row.depositInvoiceId = mapped.id;
      else row.finalInvoiceId = mapped.id;
      projectByInvoice.set(number.toLowerCase(), {
        project: row,
        stage,
        depositNumber: source.deposit_invoice_number ?? undefined,
      });
    }
    push('projects', row);
  }

  let bytes = 0;
  const sequenceRows = new Map<string, Row<'document_sequences'>>();
  const identifiers = new Set<string>();
  const namespaceNumbers = new Set<string>();
  async function document(
    kind: 'invoice' | 'receipt',
    docId: string,
    ownerId: string,
    number: string,
    day: string,
    source: z.infer<typeof original>,
  ) {
    const year = Number(day.slice(0, 4));
    if (historicalSequence(kind, number, year) !== source.sequence)
      failure('validation', 'unrecognised legacy numbering series');
    const ns = sequenceKey({ kind, year });
    const numberKey = (kind === 'receipt' ? kind : ns) + ':' + source.sequence;
    const folded = number.toLowerCase();
    if (identifiers.has(folded) || namespaceNumbers.has(numberKey))
      failure('conflict', 'legacy number collision');
    identifiers.add(folded);
    namespaceNumbers.add(numberKey);
    const exhausted = source.sequence === Number.MAX_SAFE_INTEGER;
    const old = sequenceRows.get(ns);
    if (
      !old ||
      (!old.exhausted && (exhausted || old.next! <= source.sequence))
    ) {
      sequenceRows.set(ns, {
        id: old?.id ?? newId(),
        v: 1,
        businessId,
        kind,
        year,
        floor: 1,
        exhausted,
        next: exhausted ? undefined : source.sequence + 1,
        revision: 0,
        updatedAt: timestamp,
      });
    }
    const common = {
      ...identity(),
      id: docId,
      kind,
      state: 'issued' as const,
      mime: 'application/pdf' as const,
      ownerId,
      ownerKey: kind + ':' + ownerId,
      identifier: number,
      foldedIdentifier: folded,
      year,
      sequence: source.sequence,
      filename: customerSlug(number) + '_' + docId.replaceAll('-', '') + '.pdf',
      payloadVersion: 1 as const,
      renderer: 'a4-monochrome-v1' as const,
      issuedAt: timestamp,
      sourceName: source.sourceName,
    };
    if (source.original.kind === 'missing') {
      push('documents', { ...common, artifact: 'missing_original' });
      return;
    }
    bytes += source.original.byteLength;
    if (
      bytes > BACKUP_BINARY_LIMIT ||
      source.original.byteLength > 32 * 1024 * 1024
    )
      failure('validation', 'legacy asset limit');
    const prepared = await preparePdf(
      new Blob(
        [decodeBinary(source.original.base64, source.original.byteLength)],
        { type: 'application/pdf' },
      ),
    );
    push('documents', {
      ...common,
      artifact: 'original',
      byteLength: prepared.byteLength,
      sha256: prepared.sha256,
    });
    push('document_blobs', {
      id: docId,
      v: 1,
      businessId,
      blob: prepared.blob,
    });
  }
  const auditDigest = await sha256(
    new TextEncoder().encode(canonicalJson(raw)),
  );
  for (const mapped of invoices.values()) {
    const item = mapped.entry;
    const source = item.record;
    const invoice = source.snapshot.invoice;
    const client = customer(item.customerKey);
    const currency = getCurrency(source.snapshot.business.currency);
    if (currency.scale !== 2)
      failure('validation', 'legacy Python amounts use cents');
    if (source.snapshot.business.business.name !== input.business.name)
      failure('validation', 'legacy business mismatch');
    const dueDate =
      invoice.due_date ??
      invoiceDueDate(invoice.issue_date, { kind: 'calendar_days', days: 2 });
    if (dueDate < invoice.issue_date) failure('validation', 'legacy due date');
    const discount = invoice.discount
      ? { kind: invoice.discount.type, amount: invoice.discount.amount }
      : { kind: 'none' as const };
    const sourceLines = invoice.items.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitRate: line.unit_price,
    }));
    const calculation = calculateInvoice(currency, sourceLines, discount);
    if (
      calculation.total !==
      postedAmount(source.snapshot.total_payable, currency, 'nonnegative')
    )
      failure('validation', 'legacy invoice calculation mismatch');
    const stageLink = projectByInvoice.get(
      invoice.invoice_number.toLowerCase(),
    );
    let origin: DraftOrigin = { kind: 'standard' };
    let stage: FrozenStage | undefined;
    let lines = sourceLines.map((line, i) => ({
      ...line,
      ...calculation.lines[i]!,
    }));
    if (stageLink) {
      const { project, stage: kind, depositNumber } = stageLink;
      const exact = invoiceForFrozenCharge({
        currency,
        amount: project.terms[kind],
      });
      // Reject historical exceptions rather than rewrite original obligations.
      if (
        sourceLines.length !== 1 ||
        discount.kind !== 'none' ||
        calculation.total !== exact.total ||
        calculation.lines[0]?.quantity !== '1' ||
        postedAmount(calculation.lines[0]!.unitRate, currency) !== exact.total
      )
        failure(
          'validation',
          'historical stage exception needs reconciliation',
        );
      const { currency: ignored, ...terms } = project.terms;
      void ignored;
      const deposit =
        kind === 'final'
          ? invoices.get(depositNumber!.toLowerCase())
          : undefined;
      if (kind === 'final' && !deposit)
        failure('validation', 'legacy final deposit reference');
      stage = {
        ...terms,
        projectId: project.id,
        stage: kind,
        description: project.description,
        depositInvoiceId: deposit?.id,
        depositIdentifier: kind === 'final' ? depositNumber : undefined,
      };
      origin = { kind, projectId: project.id };
      lines = [
        { description: sourceLines[0]!.description, ...exact.lines[0]! },
      ];
      if (
        postedAmount(source.snapshot.remaining_balance, currency) !==
          (kind === 'deposit' ? project.terms.final : '0.00') ||
        source.snapshot.receipt_status !==
          (kind === 'deposit' ? 'DEPOSIT RECEIVED' : 'PAID IN FULL')
      )
        failure('validation', 'legacy stage receipt snapshot');
    } else if (
      source.snapshot.receipt_status !== 'PAID IN FULL' ||
      postedAmount(source.snapshot.remaining_balance, currency) !== '0.00' ||
      /^(upfront deposit|final balance) for /i.test(
        source.snapshot.payment_purpose,
      )
    ) {
      failure(
        'validation',
        'legacy staged payment requires explicit project mapping',
      );
    }
    const b = source.snapshot.business;
    const issuer = {
      id: businessId,
      name: b.business.name,
      email: b.business.email,
      phone: b.business.whatsapp,
      timezone: input.business.timezone,
      banking: [
        'Account holder: ' + b.banking.account_holder,
        'Bank: ' + b.banking.bank_name,
        'Account number: ' + b.banking.account_number,
        'Branch code: ' + b.banking.branch_code,
      ].join('\n'),
    };
    const parties = {
      issuer,
      customer: { ...contact(invoice.customer), id: client.id },
      locale: input.locale,
      footer: present(b.defaults.footer_message),
    };
    const totals = {
      subtotal: calculation.subtotal,
      discount: calculation.discount,
      total: calculation.total,
    };
    const payload: NonNullable<Row<'invoices'>['payload']> = {
      ...parties,
      version: 1,
      renderer: 'a4-monochrome-v1',
      identifier: invoice.invoice_number,
      issueDate: invoice.issue_date,
      dueDate,
      currency,
      ...totals,
      lines,
      notes: present(invoice.notes),
      termsLine: b.defaults.payment_terms,
      stage,
    };
    let allocationId: string | undefined;
    if (source.payment) allocationId = newId();
    push('invoices', {
      ...identity(),
      id: mapped.id,
      customerId: client.id,
      origin,
      currency,
      state: 'issued',
      issueDate: invoice.issue_date,
      dueDate,
      terms: { kind: 'explicit', dueDate },
      discountRule: discount,
      notes: payload.notes,
      ...totals,
      payload,
      documentId: mapped.documentId,
      activeAllocationId: allocationId,
      projectId: stage?.projectId,
      stage: stage?.stage,
      liveKey: stage
        ? 'stage:' + stage.projectId + ':' + stage.stage
        : undefined,
    });
    for (const [position, line] of lines.entries())
      push('invoice_items', {
        id: newId(),
        v: 1,
        businessId,
        createdAt: timestamp,
        updatedAt: timestamp,
        invoiceId: mapped.id,
        position,
        ...line,
      });
    await document(
      'invoice',
      mapped.documentId,
      mapped.id,
      invoice.invoice_number,
      invoice.issue_date,
      item.invoice,
    );
    if (!source.payment) {
      if (source.receipt_number || source.receipt_path || item.receipt)
        failure('validation', 'legacy receipt without payment');
      continue;
    }
    const received = source.payment;
    if (
      postedAmount(received.amount_received, currency, 'positive') !==
        payload.total ||
      received.received_date < invoice.issue_date
    )
      failure('validation', 'legacy full payment mismatch');
    const paymentId = newId();
    const reference = present(received.payment_reference);
    const method = item.method ?? 'Not recorded in legacy record';
    const inputs: NonNullable<Row<'payments'>['receiptInputs']> = {
      ...parties,
      version: 1,
      currency,
      amount: payload.total,
      receivedDate: received.received_date,
      method,
      reference,
      allocations: [
        {
          id: allocationId!,
          targetKind: 'invoice',
          targetId: mapped.id,
          amount: payload.total,
          identifier: invoice.invoice_number,
          invoiceOrigin: origin.kind,
          stage,
          remainingProjectBalance: stage
            ? stage.stage === 'deposit'
              ? stage.final
              : '0.00'
            : undefined,
        },
      ],
    };
    push('payments', {
      id: paymentId,
      v: 1,
      businessId,
      customerId: client.id,
      kind: 'allocated',
      amount: payload.total,
      currency,
      effectiveDate: received.received_date,
      createdAt: timestamp,
      operationId: newId(),
      requestDigest: auditDigest,
      reference,
      normalisedReference: normaliseReference(reference),
      method,
      receiptInputs: inputs,
    });
    push('payment_allocations', {
      id: allocationId!,
      v: 1,
      businessId,
      paymentId,
      targetKind: 'invoice',
      targetId: mapped.id,
      amount: payload.total,
      currency,
      createdAt: timestamp,
      liveKey: 'invoice:' + mapped.id,
    });
    if (source.receipt_number) {
      if (
        !item.receipt ||
        item.receipt.date < received.received_date ||
        !source.receipt_path
      )
        failure('validation', 'legacy receipt issue evidence/date required');
      const receiptId = newId(),
        docId = newId();
      push('receipts', {
        id: receiptId,
        v: 1,
        businessId,
        paymentId,
        customerId: client.id,
        currency,
        receiptDate: item.receipt.date,
        payload: {
          ...inputs,
          renderer: 'a4-monochrome-v1',
          identifier: source.receipt_number,
          receiptDate: item.receipt.date,
        },
        documentId: docId,
        createdAt: timestamp,
        state: 'issued',
        issuedAt: timestamp,
      });
      await document(
        'receipt',
        docId,
        receiptId,
        source.receipt_number,
        item.receipt.date,
        item.receipt,
      );
    } else if (item.receipt || source.receipt_path)
      failure('validation', 'unassigned legacy receipt');
  }
  for (const row of sequenceRows.values()) push('document_sequences', row);
  push('audit_events', {
    id: newId(),
    v: 1,
    businessId,
    phase: 'legacyImport',
    subjectKind: 'business',
    subjectId: businessId,
    operationId: newId(),
    timestamp,
    effectiveDate: timestamp.slice(0, 10),
    requestDigest: auditDigest,
    result: { id: businessId },
  });
  if (
    Object.values(snapshot).reduce((sum, rows) => sum + rows.length, 0) >
    BACKUP_RECORD_LIMIT
  )
    failure('validation', 'legacy record limit');
  await validateSnapshot(snapshot);
  return snapshot;
}
