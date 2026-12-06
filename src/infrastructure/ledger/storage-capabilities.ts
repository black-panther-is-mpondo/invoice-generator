export type StorageCapability<T> =
  { status: 'available'; value: T } | { status: 'unsupported' | 'unavailable' };

async function call<T>(
  invoke: (storage: StorageManager) => Promise<T> | undefined,
): Promise<StorageCapability<T>> {
  try {
    const storage = globalThis.navigator?.storage;
    const result = storage && invoke(storage);
    if (!result) return { status: 'unsupported' };
    return { status: 'available', value: await result };
  } catch {
    return { status: 'unavailable' };
  }
}
export const estimateStorage = () => call((storage) => storage.estimate?.());
export const isStoragePersisted = () =>
  call((storage) => storage.persisted?.());
export const requestStoragePersistence = () =>
  call((storage) => storage.persist?.());
