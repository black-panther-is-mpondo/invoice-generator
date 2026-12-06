import Dexie from 'dexie';
import type { DexieOptions, Table, Transaction } from 'dexie';
import type { z } from 'zod';
import { LedgerError } from '../../application/ledger';
import type { LedgerErrorCode } from '../../application/ledger';
import { DomainError } from '../../domain/errors';
import { schemas, stores } from './schema';
import type { Row, Store } from './schema';
import { guardedFactory } from './schema-guard';
import type { Declarations } from './schema-guard';

export const LEDGER_DATABASE = 'invoice-generator-local-ledger';
export interface DatabaseOptions {
  name?: string;
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof IDBKeyRange;
  onReloadRequired?: () => void;
}
interface UpgradeStep {
  version: number;
  stores: Record<string, string | null>;
  upgrade: (transaction: Transaction) => Promise<void>;
}

export function failure(code: LedgerErrorCode, detail?: string): never {
  throw new LedgerError(code, false, detail);
}

const stateErrors = new Set([
  'invalid_transition',
  'document_conflict',
  'pending_invoice',
  'ineligible_obligation',
  'settlement_conflict',
  'stage_conflict',
  'deposit_required',
  'frozen_period',
]);

export function translate(error: unknown, upgrading = false): LedgerError {
  if (error instanceof LedgerError) return error;
  if (error instanceof DomainError) {
    return new LedgerError(
      error.code === 'sequence_exhausted'
        ? 'sequence_exhausted'
        : stateErrors.has(error.code)
          ? 'invalid_state'
          : 'validation',
      false,
      error.code,
    );
  }
  const name = error instanceof Error ? error.name : '';
  switch (name) {
    case 'ConstraintError':
      return new LedgerError('conflict', false, name);
    case 'QuotaExceededError':
      return new LedgerError('quota', true, name);
    case 'MissingAPIError':
    case 'SecurityError':
    case 'InvalidAccessError':
    case 'DatabaseClosedError':
      return new LedgerError('storage_unavailable', true, name);
    case 'VersionError':
      return new LedgerError('reload_required', true, name);
    case 'UpgradeError':
    case 'SchemaError':
      return new LedgerError('upgrade', false, name);
    case 'AbortError':
    case 'UnknownError':
      return new LedgerError(
        upgrading ? 'upgrade' : 'transaction',
        !upgrading,
        name,
      );
    default:
      return new LedgerError(upgrading ? 'upgrade' : 'transaction');
  }
}

export function decode<T>(
  schema: z.ZodType<T>,
  raw: unknown,
  subject: string,
  stored = false,
): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    failure(
      stored ? 'corrupt_record' : 'validation',
      [subject, ...(issue?.path ?? [])].join('.'),
    );
  }
  return result.data;
}

export function storedDomain<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof DomainError) failure('corrupt_record', error.code);
    throw error;
  }
}

export class LedgerDatabase extends Dexie {
  private stale = false;
  private opening?: Promise<void>;
  private rejectBlocked?: (error: LedgerError) => void;
  private schemaFault?: LedgerError;

  constructor(
    options: DatabaseOptions = {},
    upgrades: readonly UpgradeStep[] = [],
  ) {
    const dependencies: DexieOptions = {
      autoOpen: false,
      chromeTransactionDurability: 'strict',
    };
    const versions = new Map<number, Declarations>([[10, stores]]);
    let declared: Declarations = stores;
    let previous = 1;
    for (const step of upgrades) {
      if (step.version !== previous + 1)
        failure('upgrade', 'nonsequential schema');
      const next = { ...declared };
      for (const [name, indexes] of Object.entries(step.stores)) {
        if (indexes === null) delete next[name];
        else next[name] = indexes;
      }
      versions.set(step.version * 10, next);
      declared = next;
      previous = step.version;
    }
    const factory = options.indexedDB ?? Dexie.dependencies.indexedDB;
    if (factory) {
      dependencies.indexedDB = guardedFactory(
        factory,
        versions,
        previous * 10,
        (error) => {
          this.schemaFault = error;
        },
      );
    }
    if (options.IDBKeyRange !== undefined)
      dependencies.IDBKeyRange = options.IDBKeyRange;
    super(options.name ?? LEDGER_DATABASE, dependencies);
    this.version(1).stores(stores);
    for (const step of upgrades) {
      this.version(step.version).stores(step.stores).upgrade(step.upgrade);
    }
    this.on('versionchange', () => {
      this.stale = true;
      this.close();
      options.onReloadRequired?.();
      return false;
    });
    this.on('blocked', () => {
      this.rejectBlocked?.(new LedgerError('blocked', true));
      this.close();
      return false;
    });
  }

  connect(): Promise<void> {
    if (this.stale)
      return Promise.reject(new LedgerError('reload_required', true));
    if (this.isOpen()) return Promise.resolve();
    this.opening ??= Promise.race([
      new Promise<never>((_, reject) => {
        this.rejectBlocked = reject;
      }),
      super.open().then(() => {
        if (this.schemaFault) {
          this.close();
          throw this.schemaFault;
        }
      }),
    ])
      .catch((error) => {
        throw this.schemaFault ?? translate(error, true);
      })
      .finally(() => {
        this.opening = undefined;
        this.rejectBlocked = undefined;
        this.schemaFault = undefined;
      });
    return this.opening;
  }

  async run<T>(
    mode: 'r' | 'rw',
    scope: readonly Store[],
    operation: () => Promise<T>,
  ): Promise<T> {
    if (this.stale) throw new LedgerError('reload_required', true);
    if (!this.isOpen())
      throw new LedgerError('storage_unavailable', true, 'open required');
    try {
      return await this.transaction(mode, [...new Set(scope)], operation);
    } catch (error) {
      throw translate(error);
    }
  }

  rows<K extends Store>(table: K): Table<Row<K>, string> {
    return this.table(table);
  }

  read<K extends Store>(table: K, row: unknown): Row<K> {
    return decode<Row<Store>>(schemas[table], row, table, true) as Row<K>;
  }

  owned<K extends Exclude<Store, 'businesses'>>(
    table: K,
    raw: unknown,
    businessId: string,
  ): Row<K> {
    if (raw === undefined) failure('not_found', table);
    const row = this.read(table, raw);
    if (row.businessId !== businessId) failure('scope_mismatch', table);
    return row;
  }

  async getOwned<K extends Exclude<Store, 'businesses'>>(
    table: K,
    id: string,
    businessId: string,
  ): Promise<Row<K>> {
    return this.owned(table, await this.rows(table).get(id), businessId);
  }

  add<K extends Store>(table: K, row: Row<K>): PromiseLike<string> {
    return this.rows(table).add(this.read(table, row));
  }

  put<K extends Store>(table: K, row: Row<K>): PromiseLike<string> {
    return this.rows(table).put(this.read(table, row));
  }
}
