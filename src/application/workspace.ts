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
        return error.detail === 'unreadable logo image'
          ? 'This image could not be decoded. Choose another PNG, JPEG or WebP.'
          : error.detail?.startsWith('logo') || error.detail === 'binary length'
            ? 'Choose a supported image within the logo limits shown above.'
            : 'Check the submitted values and try again.';
      case 'stale_revision':
        return 'A newer version was saved. Review the latest version before trying again.';
      case 'stale_generation':
        return 'The local ledger changed. Review the latest records before trying again.';
      case 'conflict':
      case 'idempotency_mismatch':
        return 'This request conflicts with a saved change. Refresh and review the record.';
      case 'not_found':
      case 'scope_mismatch':
        return 'This record is unavailable in the current business.';
      case 'invalid_state':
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
