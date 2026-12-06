import { createContext, use } from 'react';
import type {
  InvoiceWorkspace,
  LedgerContext,
  WorkspaceLedger,
} from '@/application/ledger';

export type Capability<T> =
  { status: 'available'; value: T } | { status: 'unsupported' | 'unavailable' };
export interface LocalWorkspace {
  ledger: WorkspaceLedger;
  invoices(): Promise<InvoiceWorkspace>;
  observe(listener: () => void): () => void;
  estimate(): Promise<Capability<StorageEstimate>>;
  persisted(): Promise<Capability<boolean>>;
  persist(): Promise<Capability<boolean>>;
}
export type WorkspaceFactory = (reloadRequired: () => void) => LocalWorkspace;
export type LedgerStatus =
  | { kind: 'loading' }
  | { kind: 'error'; error: unknown }
  | {
      kind: 'open';
      workspace: LocalWorkspace;
      data?: LedgerContext;
      issue?: unknown;
    };

export const WorkspaceContext = createContext<{
  status: LedgerStatus;
  retry(): void;
  refresh(): Promise<void>;
} | null>(null);

export function useWorkspace() {
  const workspace = use(WorkspaceContext);
  if (!workspace) throw new Error('LedgerProvider is missing.');
  return workspace;
}
