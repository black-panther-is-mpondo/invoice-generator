import type { IndexableType } from 'dexie';
import type { LedgerDatabase } from './database';
import type { Row, Store } from './schema';

/** Only the read operations used by invariant checks, shared by Dexie and
 * validated in-memory backup snapshots. No transaction or write capability. */
export interface GraphQuery<T> {
  limit(count: number): GraphQuery<T>;
  toArray(): Promise<T[]>;
  first(): Promise<T | undefined>;
}
export interface GraphReader extends Pick<
  LedgerDatabase,
  'getOwned' | 'owned'
> {
  rows<K extends Store>(
    table: K,
  ): {
    where(index: string): {
      equals(value: IndexableType): GraphQuery<Row<K>>;
      between(
        lower: IndexableType,
        upper: IndexableType,
        includeLower?: boolean,
        includeUpper?: boolean,
      ): GraphQuery<Row<K>>;
    };
  };
}
