import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import type { LedgerPort } from '@/application/ledger';
import type { LocalWorkspace } from '@/app/providers/ledger-context';
import { createLedger } from '@/infrastructure/ledger';

export function testWorkspace() {
  const indexedDB = new IDBFactory();
  const ledger = createLedger({
    indexedDB,
    IDBKeyRange,
    name: 'component-fixture',
  });
  const listeners = new Set<() => void>();
  const workspace: LocalWorkspace = {
    ledger,
    invoices: async () => ledger,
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
    invoices: async () => ledger,
    observe: () => () => {},
    estimate: async () => ({ status: 'unsupported' }),
    persisted: async () => ({ status: 'unsupported' }),
    persist: async () => ({ status: 'unsupported' }),
  };
}
