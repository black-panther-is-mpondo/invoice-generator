import { LedgerError } from './ledger';
import type { Command, LedgerContext } from './ledger';

export function workspaceCommand(data: LedgerContext): Command {
  return {
    operationId: crypto.randomUUID(),
    businessId: data.business.id,
    generation: data.settings.generation,
  };
}

export function ledgerMessage(error: unknown): string {
  if (error instanceof LedgerError) {
    switch (error.code) {
      case 'validation':
        if (error.detail === 'duplicate invoice bounds')
          return 'This invoice cannot be copied into an editable draft with its saved currency or line values.';
        if (error.detail === 'invoice cancellation date')
          return 'The effective date must be on or after the issue date and no later than business today.';
        return error.detail === 'unreadable logo image'
          ? 'This image could not be decoded. Choose another PNG, JPEG or WebP.'
          : error.detail?.startsWith('logo') || error.detail === 'binary length'
            ? 'Choose a supported image within the logo limits shown above.'
            : 'Check the submitted values and try again.';
      case 'stale_revision':
        return 'A newer version was saved. Review the latest version before trying again.';
      case 'stale_review':
        return 'Invoice details changed. Open a fresh review before confirming.';
      case 'stale_generation':
        return 'The local ledger changed. Review the latest records before trying again.';
      case 'conflict':
      case 'idempotency_mismatch':
        return 'This request conflicts with a saved change. Refresh and review the record.';
      case 'not_found':
      case 'scope_mismatch':
        return 'This record is unavailable in the current business.';
      case 'invalid_state':
        if (error.detail === 'numbering recovery required')
          return 'Document numbering is locked. Reconcile the latest invoice and receipt numbers in Local storage before issuing new documents.';
        if (error.detail === 'deposit_required')
          return 'Issue and fully settle the deposit invoice before issuing the final balance.';
        if (
          error.detail === 'stage_conflict' ||
          error.detail === 'dependent final invoice'
        )
          return 'Resolve the existing live stage invoice first. Reverse or cancel the final stage before changing the deposit settlement.';
        if (error.detail === 'frozen project')
          return 'Project terms are frozen because a stage has been numbered.';
        if (error.detail === 'cancelled project')
          return 'This project is cancelled and cannot issue another invoice.';
        if (error.detail === 'archived customer')
          return 'This customer is archived. Choose an active customer to save or duplicate the draft.';
        if (error.detail === 'service availability or currency')
          return 'A linked service is archived or in another currency. Detach it or choose a compatible service.';
        if (error.detail === 'period unavailable for payment')
          return 'A selected period is already paid, cancelled or awaiting its invoice PDF. Return to the plan and review your selection.';
        if (error.detail === 'document_conflict')
          return 'Resolve the existing invoice before changing this billing period.';
        if (
          error.detail ===
          'reconcile through business today before changing state'
        )
          return 'Reconcile billing periods through today, then review the state change again.';
        if (error.detail === 'settlement_conflict')
          return 'Reverse the recorded payment before cancelling this invoice.';
        return 'This action is unavailable for the current record.';
      case 'sequence_exhausted':
        return 'This numbering sequence is exhausted.';
      case 'corrupt_record':
        return 'A saved record could not be verified. Keep this browser profile and its data for recovery.';
      case 'quota':
        return 'The browser has run out of storage. Free space outside the ledger before retrying.';
      case 'storage_unavailable':
        return 'Local storage is unavailable. Check browser settings and try again.';
      case 'upgrade':
        return 'The local database could not be opened or upgraded. Keep its data for recovery.';
      case 'reload_required':
        return 'The local database version changed. Reload this page to continue.';
      case 'blocked':
        return 'Another tab is blocking a local database upgrade. Close other tabs for this app and try again.';
      case 'transaction':
        return 'The save could not be confirmed. Retry the same request to check its outcome.';
    }
  }
  return 'The operation could not be confirmed. Try again.';
}

export function canRetryRequest(error: unknown) {
  return (
    !(error instanceof LedgerError) ||
    error.retryable ||
    error.code === 'transaction'
  );
}
