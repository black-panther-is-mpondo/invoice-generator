import Dexie from 'dexie';
import type { Transaction } from 'dexie';
import type {
  Command,
  ConfirmPayment,
  InvoiceReview,
} from '../../../src/application/ledger';
import { Operations } from '../../../src/infrastructure/ledger/core';
import { LedgerDatabase } from '../../../src/infrastructure/ledger/database';
import {
  connectLedger,
  createLedger,
} from '../../../src/infrastructure/ledger';
import { invoiceIssuance } from '../../../src/application/invoice-issuance';
import { LedgerError } from '../../../src/application/ledger';

const name = 'invoice-generator-browser-test';
const options = { name, clock: () => new Date('2026-06-12T12:00:00.000Z') };
const db = new LedgerDatabase(options);
const port = connectLedger(new Operations(options, db));
await port.open();
const initial = await port.bootstrap({
  profile: { name: 'Browser Fixture Studio', timezone: 'UTC' },
});
const scope = { businessId: initial.business.id };
const command = (): Command => ({
  ...scope,
  generation: initial.settings.generation,
  operationId: crypto.randomUUID(),
});
const blob = () =>
  new Blob(['%PDF-1.7\nA fictional Chromium fixture'], {
    type: 'application/pdf',
  });
const activeIssuance = (
  mode: 'render' | 'quota' | 'lost' | 'normal',
  label: string,
) =>
  invoiceIssuance(
    {
      ...port,
      async finalise(input) {
        const reject = () => {
          throw new DOMException(
            'Fictional browser quota',
            'QuotaExceededError',
          );
        };
        const hooks = db.rows('document_blobs').hook('creating');
        if (mode === 'quota') hooks.subscribe(reject);
        try {
          const original = await port.finalise(input);
          if (mode === 'lost') throw new LedgerError('transaction', true);
          return original;
        } finally {
          if (mode === 'quota') hooks.unsubscribe(reject);
        }
      },
    },
    {
      async render(payload) {
        if (mode === 'render') throw new Error('Fictional render failure');
        return {
          payloadVersion: 1,
          blob: new Blob(
            [`%PDF-1.7\n${label}\n${payload.identifier}\n${payload.total}`],
            { type: 'application/pdf' },
          ),
        };
      },
    },
  );
async function delivery(
  result: Awaited<
    ReturnType<ReturnType<typeof invoiceIssuance>['retryPending']>
  >,
) {
  return {
    state: result.state,
    id:
      result.state === 'reservation_unverified' ? result.id : result.invoice.id,
    identifier:
      result.state === 'reservation_unverified'
        ? undefined
        : result.invoice.identifier,
    bytes: 'original' in result ? await result.original.blob.text() : undefined,
  };
}
const upgrades = [
  {
    version: 2,
    stores: { fixture: 'id' },
    upgrade: async (transaction: Transaction) => {
      await transaction.table('fixture').add({ id: 'upgrade-committed' });
    },
  },
];

export const fixture = {
  command,
  context: () => port.context(),
  async listSample() {
    const ledger = createLedger({ ...options, name: name + '-sample' });
    await ledger.open();
    try {
      const identity = await ledger.bootstrap({
        profile: { name: 'Fictional Sample Studio', timezone: 'UTC' },
      });
      const sampleScope = { businessId: identity.business.id };
      const sampleCommand = () => ({
        ...sampleScope,
        generation: identity.settings.generation,
        operationId: crypto.randomUUID(),
      });
      const sample = await ledger.saveCustomer({
        ...sampleCommand(),
        value: { name: 'Fictional indexed customer' },
      });
      const rare = await ledger.saveCustomer({
        ...sampleCommand(),
        value: { name: 'Fictional selective match' },
      });
      const create = (customerId: string, issueDate: string) =>
        ledger.saveDraft({
          ...sampleCommand(),
          value: {
            customerId,
            issueDate,
            currencyCode: 'ZAR',
            origin: { kind: 'standard' },
            lines: [
              {
                description: 'Fictional sample line',
                quantity: '1',
                unitRate: '19.035',
              },
            ],
            discount: { kind: 'none' },
          },
        });
      await create(rare.id, '2026-01-01');
      for (let offset = 0; offset < 999; offset += 50) {
        await Promise.all(
          Array.from({ length: Math.min(50, 999 - offset) }, (_, index) => {
            const day = String(((offset + index) % 28) + 1).padStart(2, '0');
            return create(sample.id, `2026-06-${day}`);
          }),
        );
      }
      const started = performance.now();
      const first = await ledger.listInvoices(sampleScope);
      const firstMs = performance.now() - started;
      const filteredAt = performance.now();
      const filtered = await ledger.listInvoices(sampleScope, {
        prefix: 'fictional selective',
      });
      return {
        firstMs,
        filteredMs: performance.now() - filteredAt,
        firstCount: first.items.length,
        next: Boolean(first.next),
        filteredCount: filtered.items.length,
      };
    } finally {
      ledger.close();
    }
  },
  issue: async (
    id: string,
    mode: 'render' | 'quota' | 'lost' | 'normal',
    label: string,
  ) =>
    delivery(
      await activeIssuance(mode, label).issue(
        {
          ...command(),
          ...(await port.reviewInvoice(scope, id)),
          confirmed: true,
        },
        command().operationId,
      ),
    ),
  recover: async (
    id: string,
    mode: 'render' | 'quota' | 'lost' | 'normal',
    label: string,
  ) => delivery(await activeIssuance(mode, label).retryPending(command(), id)),
  customer: () =>
    port.saveCustomer({
      ...command(),
      value: { name: 'Browser Fixture Client' },
    }),
  draft: (customerId: string) =>
    port.saveDraft({
      ...command(),
      value: {
        customerId,
        currencyCode: 'ZAR',
        origin: { kind: 'standard' },
        issueDate: '2026-06-12',
        lines: [
          { description: 'Fictional work', quantity: '1', unitRate: '10' },
        ],
        discount: { kind: 'none' },
      },
    }),
  review: (id: string) => port.reviewInvoice(scope, id),
  reserve: async (id: string, review?: InvoiceReview) =>
    port.reserveInvoice({
      ...command(),
      ...(review ?? (await port.reviewInvoice(scope, id))),
    }),
  changeTerms: async (termDays: number) => {
    const { settings } = (await port.context())!;
    const { currencyCode, locale, appearance } = settings;
    return port.updateSettings({
      ...command(),
      expectedRevision: settings.revision,
      value: { termDays, currencyCode, locale, appearance },
    });
  },
  finish: (id: string) =>
    port.finalise({
      ...command(),
      id,
      expectedRevision: 0,
      blob: blob(),
      payloadVersion: 1,
    }),
  void: (id: string) =>
    port.voidInvoice({
      ...command(),
      id,
      expectedRevision: 1,
      reason: 'Browser fixture abandoned',
    }),
  document: (id: string) => port.document(scope, id),
  sequence: () => port.sequence(scope, 'invoice', 2026),
  invoice: (id: string) => port.invoice(scope, id),
  original: async (id: string) => {
    const { metadata, blob } = await port.original(scope, id);
    return { metadata, bytes: [...new Uint8Array(await blob.arrayBuffer())] };
  },
  paymentRequest: (customerId: string, invoiceId: string): ConfirmPayment => ({
    ...command(),
    customerId,
    currencyCode: 'ZAR',
    receivedDate: '2026-06-12',
    method: 'Transfer',
    confirmed: true,
    amount: '10',
    allocation: {
      kind: 'allocated',
      targets: [
        { kind: 'invoice', invoiceId, amount: '10.00', expectedRevision: 2 },
      ],
    },
  }),
  pay: (request: ConfirmPayment) => port.confirmPayment(request),
  payment: (id: string) => port.payment(scope, id),
  receipt: (paymentId: string, key = command()) =>
    port.reserveReceipt({ ...key, paymentId }),
  reverse: (paymentId: string) =>
    port.reversePayment({
      ...command(),
      paymentId,
      today: '2026-06-12',
      effectiveDate: '2026-06-12',
      reason: 'Browser fixture correction',
    }),
  abortReservation: async (id: string) => {
    const abort = () => {
      Dexie.currentTransaction?.abort();
    };
    const hook = db.rows('documents').hook('creating');
    hook.subscribe(abort);
    try {
      await port.reserveInvoice({
        ...command(),
        ...(await port.reviewInvoice(scope, id)),
      });
    } finally {
      hook.unsubscribe(abort);
    }
  },
  holdOldConnection: () =>
    new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name, 10);
      request.onsuccess = () => {
        window.addEventListener(
          'fixture-close-old',
          () => request.result.close(),
          { once: true },
        );
        resolve();
      };
      request.onerror = () => reject(request.error);
    }),
  releaseOldConnection: () =>
    window.dispatchEvent(new Event('fixture-close-old')),
  seedDirectory: async () => {
    const customer = await port.saveCustomer({
      ...command(),
      value: { name: 'Ｆictional Browser Customer' },
    });
    const service = await port.saveService({
      ...command(),
      value: {
        name: 'Ｆictional Browser Service',
        description: 'Fictional work',
        unitRate: '4.123456',
        currencyCode: 'JPY',
      },
    });
    await port.archiveService({
      ...command(),
      id: service.id,
      expectedRevision: 0,
    });
    return { customer, service };
  },
  upgradeDirectory: async () => {
    const newer = createLedger(options);
    try {
      await newer.open();
      return {
        context: await newer.context(),
        customers: await newer.listCustomers(scope, {
          prefix: 'fictional browser',
        }),
        activeServices: await newer.listServices(scope),
        archivedServices: await newer.listServices(scope, {
          prefix: 'fictional browser',
          visibility: 'archived',
        }),
      };
    } finally {
      newer.close();
    }
  },
  probeV1: async () => {
    const current = new LedgerDatabase(options);
    const ledger = connectLedger(new Operations(options, current));
    try {
      await ledger.open();
      return await ledger.context();
    } finally {
      ledger.close();
    }
  },
  upgrade: async () => {
    const newer = new LedgerDatabase(options, upgrades);
    try {
      await newer.connect();
      return {
        fixtures: await newer.table('fixture').count(),
        businesses: await newer.rows('businesses').count(),
      };
    } finally {
      newer.close();
    }
  },
};

declare global {
  interface Window {
    ledgerFixture: typeof fixture;
  }
}
window.ledgerFixture = fixture;
