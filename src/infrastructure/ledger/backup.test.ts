import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Command, LedgerContext } from '../../application/ledger';
import { connectLedger } from './index';
import { connectBackup } from './backup';
import { workspaceOperations } from './workspace';
import { canonicalJson, sha256 } from './core';
import { LedgerError } from '../../application/ledger';
import { BACKUP_FILE_LIMIT } from '../../application/backup';
import { vi } from 'vitest';

describe('private backup and historical recovery', () => {
  let ops: ReturnType<typeof workspaceOperations>;
  let ledger: ReturnType<typeof connectLedger>;
  let backup: ReturnType<typeof connectBackup>;
  let data: LedgerContext;
  let customerId: string;
  const scope = () => ({ businessId: data.business.id });
  const command = (): Command => ({
    ...scope(),
    generation: data.settings.generation,
    operationId: crypto.randomUUID(),
  });
  const pdf = new Blob(['%PDF-1.7\nFictional backup fixture'], {
    type: 'application/pdf',
  });
  async function draft() {
    return (
      await ledger.saveDraft({
        ...command(),
        value: {
          customerId,
          currencyCode: 'ZAR',
          origin: { kind: 'standard' },
          lines: [
            { description: 'Example work', quantity: '1', unitRate: '120' },
          ],
          discount: { kind: 'none' },
          issueDate: '2026-12-01',
        },
      })
    ).id;
  }
  async function issue(id: string) {
    const result = await ledger.reserveInvoice({
      ...command(),
      ...(await ledger.reviewInvoice(scope(), id)),
    });
    await ledger.finalise({
      ...command(),
      id: result.documentId!,
      expectedRevision: 0,
      blob: pdf,
      payloadVersion: 1,
    });
    return result.documentId!;
  }
  async function inspectModified(
    file: Blob,
    change: (value: Record<string, unknown>) => void,
  ) {
    const { digest: old, ...body } = JSON.parse(await file.text()) as Record<
      string,
      unknown
    >;
    void old;
    change(body);
    const digest = await sha256(new TextEncoder().encode(canonicalJson(body)));
    return backup.inspect(new Blob([JSON.stringify({ ...body, digest })]));
  }
  beforeEach(async () => {
    ops = workspaceOperations({
      name: 'backup-fixture',
      indexedDB: new IDBFactory(),
      IDBKeyRange,
      clock: () => new Date('2026-12-06T10:00:00Z'),
    });
    ledger = connectLedger(ops);
    backup = connectBackup(ops);
    await ledger.open();
    data = await ledger.bootstrap({
      profile: { name: 'Example Studio', timezone: 'Africa/Johannesburg' },
    });
    customerId = (
      await ledger.saveCustomer({
        ...command(),
        value: { name: 'Example Customer' },
      })
    ).id;
  });
  afterEach(() => ledger.close());

  it('round trips original bytes and preserves later sequence reservations and stale-generation protection', async () => {
    const id = await draft();
    const docId = await issue(id);
    const saved = await backup.exportBackup();
    const later = await draft();
    await ledger.reserveInvoice({
      ...command(),
      ...(await ledger.reviewInvoice(scope(), later)),
    });
    const oldCommand = command();
    const review = await backup.inspect(saved.blob);
    expect(review.summary.assets).toBe(1);
    expect(review.summary.totals[0]?.invoiced).toBe('120.00');
    const restored = await backup.restore(review, {
      confirmed: true,
      authoritative: false,
      floors: [],
    });
    expect(restored.settings.generation).not.toBe(data.settings.generation);
    expect(restored.settings.numberingLocked).toBe(true);
    expect(await (await ledger.original(scope(), docId)).blob.text()).toBe(
      await pdf.text(),
    );
    expect((await ledger.sequence(scope(), 'invoice', 2026))?.next).toBe(3);
    await expect(
      ledger.saveCustomer({ ...oldCommand, value: { name: 'Stale write' } }),
    ).rejects.toMatchObject({ code: 'stale_generation' });
    data = restored;
    const pending = await draft();
    await expect(
      ledger.reserveInvoice({
        ...command(),
        ...(await ledger.reviewInvoice(scope(), pending)),
      }),
    ).rejects.toMatchObject({ detail: 'numbering recovery required' });
    const current = (await ledger.context())!;
    await backup.recoverNumbering(
      {
        businessId: current.business.id,
        businessName: current.business.name,
        generation: current.settings.generation,
        ledgerRevision: current.settings.ledgerRevision,
      },
      true,
      [{ kind: 'invoice', year: 2026, floor: 20 }],
    );
    data = (await ledger.context())!;
    const numbered = await ledger.reserveInvoice({
      ...command(),
      ...(await ledger.reviewInvoice(scope(), pending)),
    });
    expect(
      (await ledger.document(scope(), numbered.documentId!)).identifier,
    ).toContain('020');
  });

  it('rejects corrupt envelopes and tampered graph links even with recomputed digest', async () => {
    await issue(await draft());
    const file = (await backup.exportBackup()).blob;
    const before = (await ledger.context())!.settings;
    await expect(backup.inspect(new Blob(['{}']))).rejects.toBeDefined();
    await expect(
      inspectModified(file, (body) => {
        const records = body.records as { invoices: { customerId: string }[] };
        records.invoices[0]!.customerId = crypto.randomUUID();
      }),
    ).rejects.toBeDefined();
    await expect(
      inspectModified(file, (body) => {
        const manifest = body.manifest as { base64: string }[];
        manifest[0]!.base64 = 'A' + manifest[0]!.base64.slice(1);
      }),
    ).rejects.toBeDefined();
    expect((await ledger.context())!.settings).toEqual(before);
  });

  it('preserves pending and void reservations, cancelled originals and reversed payments through restore', async () => {
    const cancelled = await draft();
    const original = await issue(cancelled);
    const paid = await ledger.confirmPayment({
      ...command(),
      customerId,
      currencyCode: 'ZAR',
      amount: '120.00',
      receivedDate: '2026-12-02',
      confirmed: true,
      method: 'Fictional transfer',
      allocation: {
        kind: 'allocated',
        targets: [
          {
            kind: 'invoice',
            invoiceId: cancelled,
            amount: '120.00',
            expectedRevision: 2,
          },
        ],
      },
    });
    const receipt = await ledger.reserveReceipt({
      ...command(),
      paymentId: paid.id,
    });
    await ledger.reversePayment({
      ...command(),
      paymentId: paid.id,
      today: '2026-12-06',
      effectiveDate: '2026-12-05',
      reason: 'Fictional correction',
    });
    await ledger.cancelInvoice({
      ...command(),
      id: cancelled,
      expectedRevision: 4,
      effectiveDate: '2026-12-06',
      reason: 'Fictional cancellation',
    });
    const voided = await draft();
    const reservation = await ledger.reserveInvoice({
      ...command(),
      ...(await ledger.reviewInvoice(scope(), voided)),
    });
    await ledger.voidInvoice({
      ...command(),
      id: voided,
      expectedRevision: 1,
      reason: 'Fictional void',
    });
    const pending = await ledger.reserveInvoice({
      ...command(),
      ...(await ledger.reviewInvoice(scope(), await draft())),
    });
    const saved = await backup.exportBackup();
    const review = await backup.inspect(saved.blob);
    expect(review.summary.pendingDocuments).toBe(1);
    expect(review.summary.totals[0]?.netPayments).toBe('0.00');
    data = await backup.restore(review, {
      confirmed: true,
      authoritative: false,
      floors: [],
    });
    expect(
      (await ledger.document(scope(), reservation.documentId!)).state,
    ).toBe('void');
    expect((await ledger.document(scope(), receipt.documentId!)).state).toBe(
      'void',
    );
    expect((await ledger.document(scope(), original)).state).toBe('cancelled');
    expect(await (await ledger.original(scope(), original)).blob.text()).toBe(
      await pdf.text(),
    );
    await ledger.updateSettings({
      ...command(),
      expectedRevision: data.settings.revision,
      value: {
        currencyCode: 'ZAR',
        locale: 'en-ZA',
        termDays: 5,
        appearance: 'system',
      },
    });
    expect((await ledger.context())?.settings.numberingLocked).toBe(true);
    await ledger.finalise({
      ...command(),
      id: pending.documentId!,
      expectedRevision: 0,
      payloadVersion: 1,
      blob: pdf,
    });
    expect(
      (await ledger.document(scope(), pending.documentId!)).identifier,
    ).toContain('_003_');
  });

  it('keeps an exhausted namespace from a later ledger when restoring an older export', async () => {
    await issue(await draft());
    const saved = await backup.exportBackup();
    await ledger.setSequenceFloor({
      ...command(),
      kind: 'invoice',
      year: 2026,
      floor: Number.MAX_SAFE_INTEGER,
    });
    const latest = await draft();
    await ledger.reserveInvoice({
      ...command(),
      ...(await ledger.reviewInvoice(scope(), latest)),
    });
    const review = await backup.inspect(saved.blob);
    expect(review.destinationFloors).toEqual([
      { kind: 'invoice', year: 2026, exhausted: true, next: undefined },
    ]);
    data = await backup.restore(review, {
      confirmed: true,
      authoritative: true,
      floors: [],
    });
    expect((await ledger.sequence(scope(), 'invoice', 2026))?.exhausted).toBe(
      true,
    );
    const request = await ledger.reviewInvoice(scope(), await draft());
    await expect(
      ledger.reserveInvoice({ ...command(), ...request }),
    ).rejects.toMatchObject({ code: 'sequence_exhausted' });
  });

  it('rereads a committed restore after a lost acknowledgement', async () => {
    const review = await backup.inspect((await backup.exportBackup()).blob);
    const run = ops.db.run.bind(ops.db);
    const hook = vi
      .spyOn(ops.db, 'run')
      .mockImplementationOnce(async (mode, stores, work) => {
        await run(mode, stores, work);
        throw new LedgerError('transaction', true);
      });
    try {
      const options = {
        confirmed: true,
        authoritative: false,
        floors: [],
      } as const;
      const result = await backup.restore(review, options);
      expect(result.settings.generation).not.toBe(data.settings.generation);
      expect((await ledger.context())?.settings).toEqual(result.settings);
      await expect(backup.restore(review, options)).rejects.toMatchObject({
        code: 'stale_review',
      });
    } finally {
      hook.mockRestore();
    }
  });

  it('checks the file cap before reading or parsing a backup', async () => {
    const file = new Blob(['{}']);
    Object.defineProperty(file, 'size', { value: BACKUP_FILE_LIMIT + 1 });
    const content = vi.spyOn(file, 'text');
    await expect(backup.inspect(file)).rejects.toMatchObject({
      detail: 'backup file limit',
    });
    expect(content).not.toHaveBeenCalled();
  });

  it('restores reconciled periods and recurring invoices with their frozen charges', async () => {
    const plan = await ledger.createPlan({
      ...command(),
      value: {
        customerId,
        description: 'Fictional recurring work',
        currencyCode: 'ZAR',
        cadence: 'monthly',
        start: '2026-11-01',
        due: { kind: 'fixed_day', day: 8 },
        initialCharge: '60',
      },
    });
    await ledger.reconcile({
      ...command(),
      id: plan.id,
      expectedRevision: 0,
      through: '2026-12-06',
    });
    const periods = await ledger.periods(scope(), plan.id);
    const invoice = await ledger.saveDraft({
      ...command(),
      value: {
        customerId,
        currencyCode: 'ZAR',
        origin: { kind: 'recurring', planId: plan.id, periodIndex: 0 },
        lines: [],
        discount: { kind: 'none' },
        issueDate: '2026-12-01',
      },
    });
    await issue(invoice.id);
    const saved = await backup.exportBackup();
    const review = await backup.inspect(saved.blob);
    expect(review.summary.counts.billing_periods).toBe(2);
    data = await backup.restore(review, {
      confirmed: true,
      authoritative: true,
      floors: [],
    });
    expect(await ledger.periods(scope(), plan.id)).toMatchObject(
      periods.map(({ id, start, amount }) => ({ id, start, amount })),
    );
    expect(
      (await ledger.invoice(scope(), invoice.id)).invoice.payload?.period?.id,
    ).toBe(periods[0]?.id);
  });

  it('aborts replacement if destination changed or if the browser rejects a write', async () => {
    await issue(await draft());
    const file = (await backup.exportBackup()).blob;
    let review = await backup.inspect(file);
    await ledger.saveCustomer({
      ...command(),
      value: { name: 'Later customer' },
    });
    await expect(
      backup.restore(review, {
        confirmed: true,
        authoritative: true,
        floors: [],
      }),
    ).rejects.toMatchObject({ code: 'stale_revision' });
    review = await backup.inspect(file);
    const before = (await ledger.context())!.settings;
    const hook = ops.db.rows('documents').hook('creating');
    const reject = () => {
      throw new DOMException('Fictional quota failure', 'QuotaExceededError');
    };
    hook.subscribe(reject);
    try {
      await expect(
        backup.restore(review, {
          confirmed: true,
          authoritative: true,
          floors: [],
        }),
      ).rejects.toBeDefined();
    } finally {
      hook.unsubscribe(reject);
    }
    expect((await ledger.context())!.settings).toEqual(before);
    expect((await ledger.listCustomers(scope())).items).toHaveLength(2);
    await backup.restore(review, {
      confirmed: true,
      authoritative: true,
      floors: [],
    });
    expect((await ledger.listCustomers(scope())).items).toHaveLength(1);
  });

  it('imports reviewed archived Python records into empty storage without inventing missing originals', async () => {
    const empty = workspaceOperations({
      name: 'legacy-fixture',
      indexedDB: new IDBFactory(),
      IDBKeyRange,
    });
    const target = connectLedger(empty);
    const migration = connectBackup(empty);
    await target.open();
    try {
      const source = {
        format: 'invoice-generator-legacy-migration',
        version: 1,
        business: { name: 'Example Studio', timezone: 'Africa/Johannesburg' },
        currencyCode: 'ZAR',
        locale: 'en-ZA',
        customers: [{ key: 'example', profile: { name: 'Example Customer' } }],
        projects: [] as unknown[],
        records: [
          {
            customerKey: 'example',
            invoice: {
              sequence: 1,
              sourceName: 'INV-2026-001.pdf',
              original: { kind: 'missing' },
            },
            receipt: {
              sequence: 2,
              date: '2026-12-03',
              sourceName: 'RCT-000002.pdf',
              original: { kind: 'missing' },
            },
            record: {
              snapshot: {
                business: {
                  business: {
                    name: 'Example Studio',
                    logo_path: 'assets/logo.png',
                    email: 'example@example.com',
                    whatsapp: '0000000000',
                  },
                  currency: 'ZAR',
                  banking: {
                    bank_name: 'Example Bank',
                    account_holder: 'Example Studio',
                    account_number: '0000',
                    branch_code: '0000',
                  },
                  defaults: { payment_terms: 'Pay by the due date.' },
                },
                invoice: {
                  invoice_number: 'INV-2026-001',
                  issue_date: '2026-12-01',
                  due_date: '2026-12-03',
                  customer: { name: 'Example Customer' },
                  items: [
                    {
                      description: 'Example work',
                      quantity: '1',
                      unit_price: '120.00',
                    },
                  ],
                },
                total_payable: '120.00',
                payment_purpose: 'Invoice payment',
                receipt_status: 'PAID IN FULL',
                remaining_balance: '0.00',
              },
              payment: {
                amount_received: '120.00',
                received_date: '2026-12-02',
              },
              receipt_number: 'RCT-000002',
              receipt_path: 'output/RCT-000002.pdf',
            },
          },
        ],
      };
      const originalPdf = {
        kind: 'pdf',
        byteLength: pdf.size,
        base64: Buffer.from(await pdf.arrayBuffer()).toString('base64'),
      };
      const [ordinary] = source.records;
      function stage(
        kind: 'deposit' | 'final',
        invoiceSequence: number,
        receiptSequence: number,
        amount: string,
      ) {
        const item = structuredClone(ordinary!);
        const number = `INV-2026-00${invoiceSequence}`;
        const receipt = `RCT-00000${receiptSequence}`;
        item.invoice = {
          sequence: invoiceSequence,
          sourceName: `${number}.pdf`,
          original: originalPdf,
        };
        item.receipt = {
          sequence: receiptSequence,
          sourceName: `${receipt}.pdf`,
          date: '2026-12-06',
          original: originalPdf,
        };
        item.record.receipt_number = receipt;
        item.record.receipt_path = `output/${receipt}.pdf`;
        item.record.snapshot.invoice.invoice_number = number;
        item.record.snapshot.invoice.items[0]!.unit_price = amount;
        item.record.snapshot.total_payable = amount;
        item.record.snapshot.payment_purpose = `${kind === 'deposit' ? 'Upfront deposit' : 'Final balance'} for Example project`;
        item.record.snapshot.receipt_status =
          kind === 'deposit' ? 'DEPOSIT RECEIVED' : 'PAID IN FULL';
        item.record.snapshot.remaining_balance =
          kind === 'deposit' ? '180.00' : '0.00';
        item.record.payment.amount_received = amount;
        item.record.payment.received_date =
          kind === 'deposit' ? '2026-12-02' : '2026-12-05';
        if (kind === 'final') {
          item.record.snapshot.invoice.issue_date = '2026-12-03';
          item.record.snapshot.invoice.due_date = '2026-12-05';
        }
        return item;
      }
      const deposit = stage('deposit', 2, 3, '120.00');
      const final = stage('final', 3, 4, '180.00');
      source.records.push(deposit, final);
      source.projects.push({
        customerKey: 'example',
        currencyCode: 'ZAR',
        record: {
          project_id: 'example-project',
          customer_reference: 'example',
          customer: { name: 'Example Customer' },
          service_description: 'Example project',
          project_total: '300.00',
          deposit_percentage: '40',
          deposit_status: 'paid',
          final_invoice_status: 'paid',
          deposit_invoice_number:
            deposit.record.snapshot.invoice.invoice_number,
          final_invoice_number: final.record.snapshot.invoice.invoice_number,
          deposit_payment: {
            invoice_number: deposit.record.snapshot.invoice.invoice_number,
            ...deposit.record.payment,
          },
          final_payment: {
            invoice_number: final.record.snapshot.invoice.invoice_number,
            ...final.record.payment,
          },
        },
      });
      const inconsistent = structuredClone(source);
      inconsistent.records[2]!.record.payment.amount_received = '179.00';
      await expect(
        migration.inspect(new Blob([JSON.stringify(inconsistent)])),
      ).rejects.toMatchObject({ detail: 'legacy stage payment mismatch' });
      const review = await migration.inspect(
        new Blob([JSON.stringify(source)]),
      );
      expect(review.summary.missingOriginals).toBe(2);
      const result = await migration.restore(review, {
        confirmed: true,
        authoritative: false,
        floors: [],
      });
      const scope = { businessId: result.business.id };
      const rows = (await target.listInvoices(scope)).items;
      const details = await Promise.all(
        rows.map((row) => target.invoiceDetail(scope, row.id)),
      );
      const detail = details.find(
        (item) => item.payload?.identifier === 'INV-2026-001',
      )!;
      expect(detail.payload?.identifier).toBe('INV-2026-001');
      expect(detail.document?.artifact).toBe('missing_original');
      const finalDetail = details.find(
        (item) => item.payload?.identifier === 'INV-2026-003',
      )!;
      expect(finalDetail.payload?.stage).toMatchObject({
        stage: 'final',
        depositIdentifier: 'INV-2026-002',
        final: '180.00',
      });
      expect(
        await (
          await target.original(scope, finalDetail.document!.id)
        ).blob.text(),
      ).toBe(await pdf.text());
      const originalDocs = await empty.db.rows('documents').toArray();
      const finalReceipt = originalDocs.find(
        (doc) => doc.identifier === 'RCT-000004',
      )!;
      expect(
        await (await target.original(scope, finalReceipt.id)).blob.text(),
      ).toBe(await pdf.text());
      expect((await target.sequence(scope, 'receipt', 2026))?.next).toBe(5);
      expect(result.settings.numberingLocked).toBe(true);
      expect((await migration.exportBackup()).blob.size).toBeGreaterThan(0);
    } finally {
      target.close();
    }
  });
});
