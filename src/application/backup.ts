import type { FrozenCurrency, LedgerContext } from './ledger';

export const BACKUP_FILE_LIMIT = 128 * 1024 * 1024;
export const BACKUP_BINARY_LIMIT = 80 * 1024 * 1024;
export const BACKUP_RECORD_LIMIT = 100_000;

export interface Destination {
  businessId: string;
  businessName: string;
  generation: string;
  ledgerRevision: number;
}
export interface RecoveryFloor {
  kind: 'invoice' | 'receipt';
  year: number;
  /** Next unused number, not the last issued number. */
  floor: number;
}
export interface NumberingMark {
  kind: RecoveryFloor['kind'];
  year: number;
  next?: number;
  exhausted: boolean;
}
export interface BackupSummary {
  businessId: string;
  businessName: string;
  exportedAt: string;
  counts: Readonly<Record<string, number>>;
  assets: number;
  assetBytes: number;
  missingOriginals: number;
  pendingDocuments: number;
  totals: readonly {
    currency: FrozenCurrency;
    invoiced: string;
    netPayments: string;
  }[];
  sequenceFloors: readonly NumberingMark[];
  numberingLocked: boolean;
}
export interface BackupReview {
  summary: BackupSummary;
  destination: Destination | null;
  destinationFloors: readonly NumberingMark[];
  digest: string;
}
export interface RestoreOptions {
  confirmed: true;
  /** Explicitly attest latest authoritative export or reconciled external
   * high-water marks. Without this, restore succeeds with issuance locked. */
  authoritative: boolean;
  floors: readonly RecoveryFloor[];
}
export interface BackupLedger {
  exportBackup(): Promise<{
    blob: Blob;
    filename: string;
    destination: Destination;
  }>;
  numberingReview(): Promise<{
    destination: Destination | null;
    floors: readonly NumberingMark[];
  }>;
  inspect(file: Blob): Promise<BackupReview>;
  restore(
    review: BackupReview,
    options: RestoreOptions,
  ): Promise<LedgerContext>;
  recoverNumbering(
    destination: Destination,
    confirmed: true,
    floors: readonly RecoveryFloor[],
  ): Promise<void>;
}
