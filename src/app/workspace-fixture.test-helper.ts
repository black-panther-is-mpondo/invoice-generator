import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import type { LedgerPort } from '@/application/ledger';
import { invoiceIssuance } from '@/application/invoice-issuance';
import type { LocalWorkspace } from '@/app/providers/ledger-context';
import { connectLedger } from '@/infrastructure/ledger';
import { connectPayments } from '@/infrastructure/ledger/payment-workspace';
import { connectProjects } from '@/infrastructure/ledger/project-workspace';
import { connectRecurring } from '@/infrastructure/ledger/recurring-workspace';
import { connectReporting } from '@/infrastructure/ledger/reporting';
import { connectBackup } from '@/infrastructure/ledger/backup';
import { workspaceOperations } from '@/infrastructure/ledger/workspace';
import { receiptIssuance } from '@/application/payment-workspace';

async function pdfUnavailable(): Promise<never> {
  throw new Error('PDF rendering is unavailable in this component fixture.');
}

function invoiceFixture(ledger: LedgerPort) {
  return {
    ...ledger,
    issuance: invoiceIssuance(ledger, { render: pdfUnavailable }),
    previewPdf: pdfUnavailable,
  };
}

export function testWorkspace() {
  const indexedDB = new IDBFactory();
  const operations = workspaceOperations({
    indexedDB,
    IDBKeyRange,
    name: 'component-fixture',
  });
  const ledger = connectLedger(operations);
  const listeners = new Set<() => void>();
  const workspace: LocalWorkspace = {
    ledger,
    invoices: async () => invoiceFixture(ledger),
    payments: async () => {
      const payments = connectPayments(operations);
      return {
        ...payments,
        issuance: receiptIssuance(payments, { renderReceipt: pdfUnavailable }),
      };
    },
    projects: async () => connectProjects(operations),
    recurring: async () => connectRecurring(operations),
    reporting: async () => connectReporting(operations),
    backup: async () => connectBackup(operations),
    observe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    estimate: async () => ({ status: 'unsupported' }),
    persisted: async () => ({ status: 'available', value: false }),
    persist: async () => ({ status: 'available', value: false }),
  };
  return {
    workspace,
    ledger,
    broadcast: () => listeners.forEach((listener) => listener()),
  };
}

export function emptyShellWorkspace(): LocalWorkspace {
  const ledger = {
    open: async () => {},
    close: () => {},
    context: async () => undefined,
  } as LedgerPort;
  return {
    ledger,
    invoices: async () => invoiceFixture(ledger),
    payments: pdfUnavailable,
    projects: pdfUnavailable,
    recurring: pdfUnavailable,
    reporting: pdfUnavailable,
    backup: pdfUnavailable,
    observe: () => () => {},
    estimate: async () => ({ status: 'unsupported' }),
    persisted: async () => ({ status: 'unsupported' }),
    persist: async () => ({ status: 'unsupported' }),
  };
}
