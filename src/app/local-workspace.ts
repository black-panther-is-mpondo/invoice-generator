import { liveQuery } from 'dexie';

import type { WorkspaceFactory } from './providers/ledger-context';
import { invoiceIssuance } from '@/application/invoice-issuance';
import { receiptIssuance } from '@/application/payment-workspace';
import {
  connectWorkspace,
  workspaceOperations,
} from '@/infrastructure/ledger/workspace';
import {
  estimateStorage,
  isStoragePersisted,
  requestStoragePersistence,
} from '@/infrastructure/ledger/storage-capabilities';

export const createWorkspace: WorkspaceFactory = (onReloadRequired) => {
  const operations = workspaceOperations({ onReloadRequired });
  const ledger = connectWorkspace(operations);
  const pdf = () => import('@/infrastructure/pdf/browser-renderer');
  return {
    ledger,
    invoices: async () => {
      const { connectInvoices } =
        await import('@/infrastructure/ledger/invoices');
      const invoices = connectInvoices(operations);
      return {
        ...invoices,
        issuance: invoiceIssuance(
          { ...invoices, logoOriginal: ledger.logoOriginal },
          {
            async render(payload, logo) {
              return (await pdf()).browserPdfRenderer.render(payload, logo);
            },
          },
        ),
        async previewPdf(scope, content) {
          const logo = content.issuer.logoId
            ? await ledger.logoOriginal(scope, content.issuer.logoId)
            : undefined;
          return (await pdf()).browserPdfRenderer.preview(content, logo?.blob);
        },
      };
    },
    payments: async () => {
      const { connectPayments } =
        await import('@/infrastructure/ledger/payment-workspace');
      const payments = connectPayments(operations);
      return {
        ...payments,
        issuance: receiptIssuance(payments, {
          async renderReceipt(payload, logo) {
            return (await pdf()).browserPdfRenderer.renderReceipt(
              payload,
              logo,
            );
          },
        }),
      };
    },
    projects: async () => {
      const { connectProjects } =
        await import('@/infrastructure/ledger/project-workspace');
      return connectProjects(operations);
    },
    backup: async () => {
      const { connectBackup } = await import('@/infrastructure/ledger/backup');
      return connectBackup(operations);
    },
    reporting: async () => {
      const { connectReporting } =
        await import('@/infrastructure/ledger/reporting');
      return connectReporting(operations);
    },
    recurring: async () => {
      const { connectRecurring } =
        await import('@/infrastructure/ledger/recurring-workspace');
      return connectRecurring(operations);
    },
    async reconcileOnOpen(continueWork) {
      const data = await ledger.context();
      if (!data || !continueWork()) return;
      const { connectRecurring } =
        await import('@/infrastructure/ledger/recurring-workspace');
      await connectRecurring(operations).reconcileAll(
        { businessId: data.business.id },
        data.settings.generation,
        continueWork,
      );
    },
    observe(listener) {
      const subscription = liveQuery(() => ledger.context()).subscribe({
        next: listener,
        error: listener,
      });
      return () => subscription.unsubscribe();
    },
    estimate: estimateStorage,
    persisted: isStoragePersisted,
    persist: requestStoragePersistence,
  };
};
