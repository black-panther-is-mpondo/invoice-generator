import { liveQuery } from 'dexie';

import type { WorkspaceFactory } from './providers/ledger-context';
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
  const ledger = connectWorkspace(workspaceOperations({ onReloadRequired }));
  return {
    ledger,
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
