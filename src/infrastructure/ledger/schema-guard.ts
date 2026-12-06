import { LedgerError } from '../../application/ledger';

export type Declarations = Readonly<Record<string, string>>;

function verify(
  database: IDBDatabase,
  transaction: IDBTransaction,
  declaration: Declarations,
) {
  const names = Object.keys(declaration);
  if (database.objectStoreNames.length !== names.length) return false;
  for (const [name, indexes] of Object.entries(declaration)) {
    if (!database.objectStoreNames.contains(name)) return false;
    const store = transaction.objectStore(name);
    const [key, ...secondary] = indexes.split(',');
    if (
      store.keyPath !== key ||
      store.autoIncrement ||
      store.indexNames.length !== secondary.length
    )
      return false;
    for (const definition of secondary) {
      const unique = definition.startsWith('&');
      const name = unique ? definition.slice(1) : definition;
      if (!store.indexNames.contains(name)) return false;
      const index = store.index(name);
      const path = name.startsWith('[') ? name.slice(1, -1).split('+') : name;
      if (
        index.unique !== unique ||
        index.multiEntry ||
        String(index.keyPath) !== String(path)
      )
        return false;
    }
  }
  return true;
}

/** Reject unknown physical schemas before Dexie can attempt a same-version schema repair. */
export function guardedFactory(
  factory: IDBFactory,
  versions: ReadonlyMap<number, Declarations>,
  latest: number,
  report: (error: LedgerError) => void,
): IDBFactory {
  function open(name: string, version?: number) {
    const request =
      version === undefined ? factory.open(name) : factory.open(name, version);
    let blocked = false;
    request.addEventListener('blocked', () => {
      blocked = true;
    });
    request.addEventListener('upgradeneeded', (event) => {
      const transaction = request.transaction!;
      const prior = versions.get(event.oldVersion);
      if (
        blocked ||
        (event.oldVersion !== 0 &&
          (!prior || !verify(request.result, transaction, prior)))
      ) {
        if (!blocked)
          report(new LedgerError('upgrade', false, 'physical schema mismatch'));
        event.stopImmediatePropagation();
        transaction.abort();
        request.result.close();
      }
    });
    request.addEventListener('success', () => {
      const database = request.result;
      const declared = versions.get(database.version);
      if (database.version > latest) {
        report(new LedgerError('reload_required', true));
        database.close();
      } else if (
        !declared ||
        !database.objectStoreNames.length ||
        !verify(
          database,
          database.transaction([...database.objectStoreNames], 'readonly'),
          declared,
        )
      ) {
        report(new LedgerError('upgrade', false, 'physical schema mismatch'));
        database.close();
      }
    });
    return request;
  }
  return new Proxy(factory, {
    get(target, property) {
      if (property === 'open') return open;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
