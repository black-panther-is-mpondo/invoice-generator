import type { WorkspaceLedger } from '../../application/ledger';
import { binaryOf, verifyOriginal } from './assets';
import { Operations } from './core';
import type { LedgerOptions } from './core';
import { decode, failure, LedgerDatabase } from './database';
import { directoryUpgrades, listDirectory } from './directory';
import { profiles } from './profiles';
import { id, numberedKind, year } from './schema';
import { readSequence, setSequenceFloor } from './sequences';

export function workspaceOperations(options: LedgerOptions) {
  return new Operations(
    options,
    new LedgerDatabase(options, directoryUpgrades),
  );
}

export function connectWorkspace(ops: Operations): WorkspaceLedger {
  const { db } = ops;
  return {
    open: () => db.connect(),
    close: () => db.close(),
    bootstrap: (input) => ops.bootstrap(input),
    context: () => ops.context(),
    ...profiles(ops),
    listCustomers: async (scope, query = {}) =>
      ops.read(scope, ['customers'], (businessId) =>
        listDirectory(db, 'customers', businessId, query),
      ),
    listServices: async (scope, query = {}) =>
      ops.read(scope, ['services'], (businessId) =>
        listDirectory(db, 'services', businessId, query),
      ),
    customer: async (scope, rawId) =>
      ops.read(scope, ['customers'], (businessId) =>
        db.getOwned('customers', decode(id, rawId, 'customer'), businessId),
      ),
    service: async (scope, rawId) =>
      ops.read(scope, ['services'], (businessId) =>
        db.getOwned('services', decode(id, rawId, 'service'), businessId),
      ),

    logoOriginal: async (scope, rawId) => {
      const result = await ops.read(
        scope,
        ['documents', 'document_blobs'],
        async (businessId) => {
          const metadata = await db.getOwned(
            'documents',
            decode(id, rawId, 'logo'),
            businessId,
          );
          if (metadata.kind !== 'logo')
            failure('corrupt_record', 'business logo');
          return { metadata, blob: await binaryOf(db, metadata) };
        },
      );
      return verifyOriginal(result);
    },
    sequence: async (scope, rawKind, rawYear) =>
      ops.read(scope, ['document_sequences'], (businessId) =>
        readSequence(
          db,
          businessId,
          decode(numberedKind, rawKind, 'number kind'),
          decode(year, rawYear, 'number year'),
        ),
      ),
    setSequenceFloor: (input) => setSequenceFloor(ops, input),
  };
}
