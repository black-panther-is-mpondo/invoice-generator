import type { Transaction } from 'dexie';
import { z } from 'zod';

import type { DirectoryQuery } from '../../application/ledger';
import { decode, failure } from './database';
import type { LedgerDatabase } from './database';
import { id, schemas, stores } from './schema';

const directoryIndex = '[businessId+visibility+searchName+id]';
const nameKey = z.string().min(1).max(1179648);
const page = z.strictObject({
  prefix: z.string().max(65536).optional(),
  visibility: z.enum(['active', 'archived']).optional(),
  after: z.strictObject({ nameKey, id }).optional(),
  limit: z.int().min(1).max(100).optional(),
});

export function normalizedName(name: string) {
  return name.normalize('NFKC').trim().toLowerCase();
}

function prefixEnd(prefix: string): string | undefined {
  for (let i = prefix.length - 1; i >= 0; i--) {
    const code = prefix.charCodeAt(i);
    if (code < 65535) return prefix.slice(0, i) + String.fromCharCode(code + 1);
  }
}

export const directoryUpgrades = [
  {
    version: 2,
    stores: {
      customers: stores.customers + ',' + directoryIndex,
      services: stores.services + ',' + directoryIndex,
    },
    async upgrade(transaction: Transaction) {
      for (const table of ['customers', 'services'] as const) {
        await transaction
          .table(table)
          .toCollection()
          .modify((raw: unknown, ctx) => {
            const row =
              table === 'customers'
                ? decode(schemas.customers, raw, table, true)
                : decode(schemas.services, raw, table, true);
            ctx.value = {
              ...row,
              visibility: row.archivedAt ? 'archived' : 'active',
              searchName: normalizedName(row.name),
            };
          });
      }
    },
  },
];

export async function listDirectory<K extends 'customers' | 'services'>(
  db: LedgerDatabase,
  table: K,
  businessId: string,
  query: DirectoryQuery,
) {
  const {
    prefix: raw = '',
    visibility = 'active',
    after,
    limit = 25,
  } = decode(page, query, 'directory page');
  const prefix = normalizedName(raw);
  if (after && !after.nameKey.startsWith(prefix))
    failure('validation', 'directory cursor');
  const end = prefixEnd(prefix);
  const key = [businessId, visibility];
  const rows = await db
    .rows(table)
    .where(directoryIndex)
    .between(
      after ? [...key, after.nameKey, after.id] : [...key, prefix],
      [...key, end ?? []],
      !after,
      false,
    )
    .limit(limit + 1)
    .toArray();
  const valid = rows.map((rawRow) => {
    const row = db.owned(table, rawRow, businessId);
    if (
      row.visibility !== visibility ||
      Boolean(row.archivedAt) !== (visibility === 'archived') ||
      row.searchName !== normalizedName(row.name) ||
      !row.searchName.startsWith(prefix)
    )
      failure('corrupt_record', 'directory index');
    return row;
  });
  const items = valid.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    next:
      last?.searchName && valid.length > limit
        ? { nameKey: last.searchName, id: last.id }
        : undefined,
  };
}
