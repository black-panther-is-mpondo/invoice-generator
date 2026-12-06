import { createContext, use } from 'react';
import type {
  InvoiceWorkspace as InvoiceLedger,
  LedgerContext,
  PreparedPdf,
  Scope,
  WorkspaceLedger,
} from '@/application/ledger';
import type {
  InvoicePreview,
  invoiceIssuance,
} from '@/application/invoice-issuance';

import type {
  PaymentLedger,
  receiptIssuance,
} from '@/application/payment-workspace';

import type { ProjectLedger } from '@/application/project-workspace';
import type { RecurringLedger } from '@/application/recurring-workspace';
import type { ReportingLedger } from '@/application/reporting';
import type { BackupLedger } from '@/application/backup';

export interface PaymentWorkspace extends PaymentLedger {
  issuance: ReturnType<typeof receiptIssuance>;
}

export interface InvoiceWorkspace extends InvoiceLedger {
  issuance: ReturnType<typeof invoiceIssuance>;
  previewPdf(scope: Scope, content: InvoicePreview): Promise<PreparedPdf>;
}

export type Capability<T> =
  { status: 'available'; value: T } | { status: 'unsupported' | 'unavailable' };
export interface LocalWorkspace {
  ledger: WorkspaceLedger;
  invoices(): Promise<InvoiceWorkspace>;
  payments(): Promise<PaymentWorkspace>;
  projects(): Promise<ProjectLedger>;
  recurring(): Promise<RecurringLedger>;
  reporting(): Promise<ReportingLedger>;
  backup(): Promise<BackupLedger>;
  reconcileOnOpen?(continueWork: () => boolean): Promise<void>;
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
