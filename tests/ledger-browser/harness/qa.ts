import type { Command } from '../../../src/application/ledger';
import { connectLedger } from '../../../src/infrastructure/ledger';
import { connectBackup } from '../../../src/infrastructure/ledger/backup';
import { connectReporting } from '../../../src/infrastructure/ledger/reporting';
import { connectRecurring } from '../../../src/infrastructure/ledger/recurring-workspace';
import { workspaceOperations } from '../../../src/infrastructure/ledger/workspace';

const today = '2026-06-12';
const clock = () => new Date(today + 'T12:00:00.000Z');

async function sampleLogo() {
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 100;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 240, 100);
  ctx.fillStyle = '#222222';
  ctx.fillRect(12, 12, 76, 76);
  ctx.font = '20px sans-serif';
  ctx.fillText('Example', 100, 54);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error('Fixture logo failed')),
      'image/png',
    ),
  );
}
function percentile(values: number[], fraction: number) {
  return [...values].sort((a, b) => a - b)[
    Math.ceil(values.length * fraction) - 1
  ]!;
}

/** Private, test-only origin. Use the public operation contracts, not raw
 * IndexedDB mutations, so representative ledgers satisfy real validation. */
export async function makeQaFixture(size: 'small' | 'representative') {
  const counts =
    size === 'small'
      ? { customers: 5, invoices: 12, plans: 1, periods: 12 }
      : { customers: 250, invoices: 1000, plans: 10, periods: 120 };
  const ops = workspaceOperations({
    name: 'invoice-generator-qa-' + crypto.randomUUID(),
    clock,
  });
  const ledger = connectLedger(ops);
  const recurring = connectRecurring(ops);
  await ledger.open();
  try {
    const data = await ledger.bootstrap({
      profile: { name: 'Fictional QA Studio', timezone: 'UTC' },
    });
    const scope = { businessId: data.business.id };
    const command = (): Command => ({
      ...scope,
      generation: data.settings.generation,
      operationId: crypto.randomUUID(),
    });
    const logo = await sampleLogo();
    await ledger.replaceLogo({
      ...command(),
      expectedRevision: data.business.revision,
      blob: logo,
      sourceName: 'fictional-logo.png',
    });
    const customers: string[] = [];
    for (let i = 0; i < counts.customers; i++) {
      const customer = await ledger.saveCustomer({
        ...command(),
        value: { name: 'Example Customer ' + String(i + 1).padStart(3, '0') },
      });
      customers.push(customer.id);
    }
    const draft = async (i: number) =>
      (
        await ledger.saveDraft({
          ...command(),
          value: {
            customerId: customers[i % customers.length]!,
            currencyCode: 'ZAR',
            origin: { kind: 'standard' },
            issueDate: '2026-06-' + String((i % 10) + 1).padStart(2, '0'),
            lines: [
              {
                description: 'Fictional design',
                quantity: '2',
                unitRate: '25.00',
              },
              {
                description: 'Fictional support',
                quantity: '1',
                unitRate: '10.00',
              },
            ],
            discount: { kind: 'none' },
          },
        })
      ).id;
    const first = await draft(0);
    const reserve = await ledger.reserveInvoice({
      ...command(),
      ...(await ledger.reviewInvoice(scope, first)),
    });
    const payload = (await ledger.invoiceDetail(scope, first)).payload!;
    const importStart = performance.now();
    const { browserPdfRenderer } =
      await import('../../../src/infrastructure/pdf/browser-renderer');
    const importMs = performance.now() - importStart;
    const coldStart = performance.now();
    const pdf = await browserPdfRenderer.render(payload, logo);
    const coldMs = performance.now() - coldStart;
    const warm: number[] = [];
    for (let i = 0; i < 20; i++) {
      const start = performance.now();
      await browserPdfRenderer.render(payload, logo);
      warm.push(performance.now() - start);
    }
    const commitStart = performance.now();
    await ledger.finalise({
      ...command(),
      id: reserve.documentId!,
      expectedRevision: 0,
      ...pdf,
    });
    const commitMs = performance.now() - commitStart;
    // Bulk records deliberately use tiny synthetic PDF fixture bytes.
    // They exercise storage and financial metadata, not PDF appearance.
    const synthetic = new Blob(
      ['%PDF-1.7\nFictional QA storage fixture only'],
      { type: 'application/pdf' },
    );
    for (let i = 1; i < counts.invoices - 1; i++) {
      const invoiceId = await draft(i);
      const numbered = await ledger.reserveInvoice({
        ...command(),
        ...(await ledger.reviewInvoice(scope, invoiceId)),
      });
      await ledger.finalise({
        ...command(),
        id: numbered.documentId!,
        expectedRevision: 0,
        payloadVersion: 1,
        blob: synthetic,
      });
      if (i % 3 === 0) {
        const invoice = await ledger.invoiceDetail(scope, invoiceId);
        await ledger.confirmPayment({
          ...command(),
          confirmed: true,
          customerId: customers[i % customers.length]!,
          currencyCode: 'ZAR',
          amount: invoice.total,
          // A customer can recur after 750 invoices in the large fixture.
          // Use a distinct settlement date for the second cycle.
          receivedDate: i >= counts.customers * 3 ? '2026-06-11' : today,
          method: 'Fictional transfer',
          reference: 'QA-' + i,
          allocation: {
            kind: 'allocated',
            targets: [
              {
                kind: 'invoice',
                invoiceId,
                amount: invoice.total,
                expectedRevision: invoice.revision,
              },
            ],
          },
        });
      }
    }
    const draftId = await draft(counts.invoices - 1);
    for (let i = 0; i < counts.plans; i++) {
      const plan = await recurring.createPlan({
        ...command(),
        value: {
          customerId: customers[i]!,
          currencyCode: 'ZAR',
          description: 'Fictional recurring plan ' + i,
          start: '2025-07-01',
          end: '2026-06-01',
          cadence: 'monthly',
          due: { kind: 'fixed_day', day: 1 },
          initialCharge: '25.00',
        },
      });
      await recurring.reconcilePlan(scope, plan.id, data.settings.generation);
    }
    const observed = await Promise.all([
      ops.db.rows('customers').count(),
      ops.db.rows('invoices').count(),
      ops.db.rows('recurring_plans').count(),
      ops.db.rows('billing_periods').count(),
    ]);
    if (
      observed.join(',') !==
      [counts.customers, counts.invoices, counts.plans, counts.periods].join(
        ',',
      )
    )
      throw new Error('QA fixture count mismatch');
    const report = connectReporting(ops);
    const queries: {
      reportMs: number;
      firstPageMs: number;
      selectiveSearchMs: number;
    }[] = [];
    const paid = Math.floor((counts.invoices - 2) / 3);
    const expected = {
      invoiced: ((counts.invoices - 1) * 60).toFixed(2),
      netPayments: (paid * 60).toFixed(2),
      outstanding: (
        (counts.invoices - 1 - paid) * 60 +
        counts.periods * 25
      ).toFixed(2),
    };
    for (let i = 0; i < 5; i++) {
      let start = performance.now();
      const summary = await report.report(scope, {
        from: '2025-07-01',
        through: '2026-06-30',
        currencyCode: 'ZAR',
      });
      const reportMs = performance.now() - start;
      const result = summary.currencies[0]!;
      if (
        result.invoiced !== expected.invoiced ||
        result.netPayments !== expected.netPayments ||
        result.outstanding !== expected.outstanding
      )
        throw new Error(
          'QA report totals do not match independent fictional expectations',
        );
      start = performance.now();
      const first = await ledger.listInvoices(scope);
      const firstPageMs = performance.now() - start;
      if (first.items.length !== Math.min(25, counts.invoices))
        throw new Error('QA invoice page count mismatch');
      start = performance.now();
      const filtered = await ledger.listInvoices(scope, {
        prefix: 'Example Customer ' + String(counts.customers).padStart(3, '0'),
      });
      const selectiveSearchMs = performance.now() - start;
      if (
        !filtered.items.length ||
        filtered.items.some(
          (row) =>
            row.customerName !==
            'Example Customer ' + String(counts.customers).padStart(3, '0'),
        )
      )
        throw new Error('QA selective list mismatch');
      queries.push({ reportMs, firstPageMs, selectiveSearchMs });
    }
    const exportStart = performance.now();
    const backup = await connectBackup(ops).exportBackup();
    const exportMs = performance.now() - exportStart;
    return {
      counts,
      expected,
      queries,
      draftId,
      backup: await backup.blob.text(),
      pdf: {
        importMs,
        coldMs,
        commitMs,
        warm,
        p95: percentile(warm, 0.95),
        byteLength: pdf.blob.size,
      },
      exportMs,
    };
  } finally {
    ledger.close();
  }
}

declare global {
  interface Window {
    makeQaFixture: typeof makeQaFixture;
  }
}
window.makeQaFixture = makeQaFixture;
