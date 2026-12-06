import { z } from 'zod';
import type {
  BackupLedger,
  BackupReview,
  BackupSummary,
  Destination,
  RecoveryFloor,
  RestoreOptions,
} from '../../application/backup';
import {
  BACKUP_BINARY_LIMIT,
  BACKUP_FILE_LIMIT,
  BACKUP_RECORD_LIMIT,
} from '../../application/backup';
import type { LedgerContext } from '../../application/ledger';
import { LedgerError } from '../../application/ledger';
import { reportTotals } from '../../domain/reporting';
import { canonicalJson, nextRevision, sha256 } from './core';
import { currencyOf } from './graph';
import type { Operations } from './core';
import { decode, failure } from './database';
import { prepareLogo, preparePdf } from './assets';
import { convertLegacy, isLegacyBundle } from './legacy-migration';
import {
  decodeRecords,
  emptySnapshot,
  recordTables,
  sequenceKey,
  tableNames,
  validateSnapshot,
} from './backup-snapshot';
import type { Snapshot } from './backup-snapshot';
import {
  hash,
  id,
  instant,
  numberedKind,
  positive,
  revision,
  schemas,
  year,
} from './schema';
import type { Row, Store } from './schema';

const format = 'invoice-generator-backup';
const manifestEntry = z.strictObject({
  id,
  mime: z.enum(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']),
  byteLength: positive,
  sha256: hash,
  base64: z.string(),
});
const bodySchema = z.strictObject({
  format: z.literal(format),
  version: z.literal(1),
  schemaVersion: z.literal(2),
  exportedAt: instant,
  businessId: id,
  records: z.record(z.string(), z.unknown()),
  manifest: z.array(manifestEntry).max(BACKUP_RECORD_LIMIT),
});
const envelope = bodySchema.extend({ digest: hash });
type Body = z.infer<typeof bodySchema>;
const destinationSchema = z.strictObject({
  businessId: id,
  businessName: z.string(),
  generation: id,
  ledgerRevision: revision,
});
const floorSchema = z.strictObject({
  kind: numberedKind,
  year,
  floor: positive,
});
const optionsSchema = z.strictObject({
  confirmed: z.literal(true),
  authoritative: z.boolean(),
  floors: z.array(floorSchema).max(19998),
});
const encoder = new TextEncoder();
const digest = (body: unknown) => sha256(encoder.encode(canonicalJson(body)));
function destination(context: LedgerContext | undefined): Destination | null {
  return context
    ? {
        businessId: context.business.id,
        businessName: context.business.name,
        generation: context.settings.generation,
        ledgerRevision: context.settings.ledgerRevision,
      }
    : null;
}
function assertDestination(
  expected: Destination | null,
  current: Destination | null,
) {
  if (
    expected?.generation !== current?.generation ||
    expected?.businessId !== current?.businessId
  )
    failure('stale_generation');
  if (expected?.ledgerRevision !== current?.ledgerRevision)
    failure('stale_revision');
}
function base64(bytes: Uint8Array) {
  const parts: string[] = [];
  // Multiple of three, so intermediate chunks do not add padding.
  for (let i = 0; i < bytes.length; i += 24576)
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
  return parts.join('');
}
function decodeBase64(value: string, length: number) {
  if (
    value.length !== 4 * Math.ceil(length / 3) ||
    /[^A-Za-z0-9+/=]/.test(value) ||
    value.slice(0, -2).includes('=')
  )
    failure('validation', 'backup base64');
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (let i = 0; i < value.length; i += 32768) {
    let decoded: string;
    try {
      decoded = atob(value.slice(i, i + 32768));
    } catch {
      failure('validation', 'backup base64');
    }
    if (offset + decoded.length > length)
      failure('validation', 'backup binary length');
    for (let j = 0; j < decoded.length; j++)
      bytes[offset++] = decoded.charCodeAt(j);
  }
  if (offset !== length || base64(bytes) !== value)
    failure('validation', 'backup binary encoding');
  return bytes;
}
async function checkAsset(row: Row<'documents'>, blob: Blob) {
  const prepared =
    row.kind === 'logo'
      ? await prepareLogo(blob)
      : await preparePdf(blob, row.sha256);
  if (
    prepared.mime !== row.mime ||
    prepared.byteLength !== row.byteLength ||
    prepared.sha256 !== row.sha256
  )
    failure('corrupt_record', 'backup asset digest');
}
function summarize(snapshot: Snapshot, exportedAt: string): BackupSummary {
  const totals = reportTotals();
  for (const row of snapshot.invoices)
    if (row.state === 'issued')
      totals.add('invoiced', currencyOf(row), row.total);
  for (const row of snapshot.payments)
    totals.add('netPayments', currencyOf(row), row.amount);
  return {
    businessId: snapshot.businesses[0]!.id,
    businessName: snapshot.businesses[0]!.name,
    exportedAt,
    counts: Object.fromEntries(tableNames.map((k) => [k, snapshot[k].length])),
    assets: snapshot.document_blobs.length,
    assetBytes: snapshot.document_blobs.reduce(
      (sum, row) => sum + row.blob.size,
      0,
    ),
    missingOriginals: snapshot.documents.filter(
      (row) => row.artifact === 'missing_original',
    ).length,
    pendingDocuments: snapshot.documents.filter(
      (row) => row.state === 'pending_pdf',
    ).length,
    totals: totals.result().map(({ currency, invoiced, netPayments }) => ({
      currency,
      invoiced,
      netPayments,
    })),
    sequenceFloors: numberingMarks(snapshot.document_sequences),
    numberingLocked: Boolean(snapshot.settings[0]!.numberingLocked),
  };
}
function numberingMarks(rows: Row<'document_sequences'>[]) {
  return rows
    .map(({ kind, year, next, exhausted }) => ({ kind, year, next, exhausted }))
    .sort((a, b) => a.year - b.year || a.kind.localeCompare(b.kind));
}
async function encodeSnapshot(snapshot: Snapshot, exportedAt: string) {
  await validateSnapshot(snapshot);
  let bytes = 0;
  const docs = new Map(snapshot.documents.map((row) => [row.id, row]));
  const manifest: Body['manifest'] = [];
  for (const row of snapshot.document_blobs) {
    bytes += row.blob.size;
    if (bytes > BACKUP_BINARY_LIMIT)
      failure('validation', 'backup binary limit');
    const doc = docs.get(row.id)!;
    await checkAsset(doc, row.blob);
    manifest.push({
      id: row.id,
      mime: doc.mime,
      byteLength: doc.byteLength!,
      sha256: doc.sha256!,
      base64: base64(new Uint8Array(await row.blob.arrayBuffer())),
    });
  }
  const body: Body = {
    format,
    version: 1,
    schemaVersion: 2,
    exportedAt,
    businessId: snapshot.businesses[0]!.id,
    records: Object.fromEntries(
      recordTables.map((table) => [table, snapshot[table]]),
    ),
    manifest,
  };
  const content = JSON.stringify({ ...body, digest: await digest(body) });
  const blob = new Blob([content], { type: 'application/json' });
  if (blob.size > BACKUP_FILE_LIMIT) failure('validation', 'backup file limit');
  return {
    blob,
    filename:
      'invoice_generator_backup_' +
      exportedAt.slice(0, 19).replace(/[^0-9]/g, '') +
      '.json',
  };
}
async function readBackup(file: Blob, newId: () => string) {
  if (file.size < 1 || file.size > BACKUP_FILE_LIMIT)
    failure('validation', 'backup file limit');
  let raw: unknown;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    failure('validation', 'invalid backup JSON');
  }
  if (isLegacyBundle(raw)) {
    const exportedAt = new Date().toISOString();
    const snapshot = await convertLegacy(raw, exportedAt, newId, decodeBase64);
    return {
      snapshot,
      digest: await digest(raw),
      summary: summarize(snapshot, exportedAt),
      legacy: true,
    };
  }
  const { digest: claimed, ...body } = decode(envelope, raw, 'backup envelope');
  const snapshot = decodeRecords(body.records);
  if (
    recordTables.reduce((sum, table) => sum + snapshot[table].length, 0) +
      body.manifest.length >
    BACKUP_RECORD_LIMIT
  )
    failure('validation', 'backup total record limit');
  if ((await digest(body)) !== claimed)
    failure('corrupt_record', 'backup envelope digest');
  if (snapshot.businesses[0]?.id !== body.businessId)
    failure('scope_mismatch', 'backup envelope scope');
  const docs = new Map(snapshot.documents.map((row) => [row.id, row]));
  const seen = new Set<string>();
  let bytes = 0;
  for (const entry of body.manifest) {
    bytes += entry.byteLength;
    if (bytes > BACKUP_BINARY_LIMIT || seen.has(entry.id))
      failure('validation', 'backup manifest limit or duplicate');
    seen.add(entry.id);
    const row = docs.get(entry.id);
    if (
      !row ||
      row.artifact !== 'original' ||
      row.mime !== entry.mime ||
      row.byteLength !== entry.byteLength ||
      row.sha256 !== entry.sha256
    )
      failure('corrupt_record', 'backup manifest metadata');
    if (entry.byteLength > (row.kind === 'logo' ? 4 : 32) * 1024 * 1024)
      failure('validation', 'backup asset limit');
    const blob = new Blob([decodeBase64(entry.base64, entry.byteLength)], {
      type: entry.mime,
    });
    await checkAsset(row, blob);
    snapshot.document_blobs.push({
      id: entry.id,
      v: 1,
      businessId: body.businessId,
      blob,
    });
  }
  await validateSnapshot(snapshot);
  return {
    snapshot,
    digest: claimed,
    summary: summarize(snapshot, body.exportedAt),
  };
}

/** Merge current and imported high-water marks, never lower a next number.
 * Exhausted namespaces remain exhausted. Keep imported sequence UUIDs for
 * audit links and create fresh UUIDs only for a newly retained namespace. */
function mergeFloors(
  snapshot: Snapshot,
  prior: readonly Row<'document_sequences'>[],
  floors: readonly RecoveryFloor[],
  newId: () => string,
  timestamp: string,
) {
  const businessId = snapshot.businesses[0]!.id;
  const sequences = new Map(
    snapshot.document_sequences.map((row) => [sequenceKey(row), row]),
  );
  const supplied = new Set<string>();
  for (const floor of floors) {
    const key = sequenceKey(floor);
    if (supplied.has(key)) failure('validation', 'duplicate recovery floor');
    supplied.add(key);
  }
  function raise(
    kind: RecoveryFloor['kind'],
    year: number,
    floor: number,
    next: number | undefined,
    exhausted: boolean,
  ) {
    const key = sequenceKey({ kind, year });
    const old = sequences.get(key);
    const high = Math.max(floor, old?.floor ?? 1);
    const done = exhausted || Boolean(old?.exhausted);
    const target = done ? undefined : Math.max(next ?? 1, old?.next ?? 1, high);
    if (
      old &&
      old.floor === high &&
      old.next === target &&
      old.exhausted === done
    )
      return;
    const value: Row<'document_sequences'> = {
      id: old?.id ?? newId(),
      v: 1,
      businessId,
      kind,
      year,
      floor: high,
      next: target,
      exhausted: done,
      revision: old ? nextRevision(old.revision) : 0,
      updatedAt: timestamp,
    };
    sequences.set(
      key,
      decode(schemas.document_sequences, value, 'recovery sequence'),
    );
  }
  for (const row of prior)
    raise(row.kind, row.year, row.floor, row.next, row.exhausted);
  for (const row of floors)
    raise(row.kind, row.year, row.floor, row.floor, false);
  snapshot.document_sequences = [...sequences.values()];
}
export function connectBackup(ops: Operations): BackupLedger {
  const { db } = ops;
  let pending: { snapshot: Snapshot; review: BackupReview } | undefined;
  async function activeContext() {
    const business = await ops.active();
    if (!business) {
      if (await db.rows('businesses').count())
        failure('corrupt_record', 'inactive destination');
      return undefined;
    }
    return ops.scoped(business.id);
  }
  async function snapshot() {
    return db.run('r', tableNames, async () => {
      const result = emptySnapshot();
      let count = 0;
      for (const table of tableNames) {
        count += await db.rows(table).count();
        if (count > BACKUP_RECORD_LIMIT)
          failure('validation', 'backup record limit');
      }
      for (const table of tableNames) {
        const rows = await db.rows(table).toArray();
        (result[table] as Row<Store>[]) = rows.map((row) =>
          db.read(table, row),
        );
      }
      return result;
    });
  }
  async function addRows<K extends Store>(table: K, rows: Row<K>[]) {
    if (rows.length) await db.rows(table).bulkAdd(rows);
  }
  async function numberingReview() {
    return db.run(
      'r',
      ['businesses', 'settings', 'document_sequences'],
      async () => {
        const context = await activeContext();
        const rows = await db.rows('document_sequences').toArray();
        if (rows.some((row) => row.businessId !== context?.business.id))
          failure('corrupt_record', 'destination sequence scope');
        return {
          destination: destination(context),
          floors: numberingMarks(
            rows.map((row) => db.read('document_sequences', row)),
          ),
        };
      },
    );
  }
  return {
    numberingReview,
    async exportBackup() {
      const value = await snapshot();
      const file = await encodeSnapshot(value, ops.timestamp());
      return {
        ...file,
        destination: destination({
          business: value.businesses[0]!,
          settings: value.settings[0]!,
        })!,
      };
    },
    async inspect(file) {
      pending = undefined;
      const parsed = await readBackup(file, ops.newId);
      const current = await numberingReview();
      const review: BackupReview = {
        summary: parsed.summary,
        digest: parsed.digest,
        destination: current.destination,
        destinationFloors: current.floors,
      };
      if (
        review.destination &&
        (parsed.legacy ||
          review.destination.businessId !== review.summary.businessId)
      )
        failure(
          'scope_mismatch',
          parsed.legacy
            ? 'legacy requires empty storage'
            : 'different business replacement',
        );
      pending = { snapshot: parsed.snapshot, review: structuredClone(review) };
      return review;
    },
    async restore(review: BackupReview, rawOptions: RestoreOptions) {
      const options = decode(optionsSchema, rawOptions, 'restore options');
      const prepared = pending;
      if (!prepared || canonicalJson(prepared.review) !== canonicalJson(review))
        failure('stale_review', 'backup review');
      const timestamp = ops.timestamp();
      const operationId = ops.newId();
      const generation = ops.newId();
      const requestDigest = await digest({ phase: 'restore', review, options });
      // Do not perform asynchronous hashing or file reads inside the write transaction.
      try {
        const result = await db.run('rw', tableNames, async () => {
          const current = await activeContext();
          assertDestination(review.destination, destination(current));
          if (current && current.business.id !== review.summary.businessId)
            failure('scope_mismatch', 'different business replacement');
          if (!current) {
            for (const table of tableNames)
              if (await db.rows(table).limit(1).count())
                failure(
                  'corrupt_record',
                  'nonempty destination without business',
                );
          }
          const prior = await db.rows('document_sequences').toArray();
          if (prior.some((row) => row.businessId !== review.summary.businessId))
            failure('corrupt_record', 'destination sequence scope');
          const highWater = new Map(
            prior.map((row) => [sequenceKey(row), row]),
          );
          for (const raw of await db.rows('documents').toArray()) {
            const row = db.read('documents', raw);
            if (row.businessId !== review.summary.businessId)
              failure('corrupt_record', 'destination document scope');
            if (row.kind === 'logo') continue;
            const seq = highWater.get(
              sequenceKey({ kind: row.kind, year: row.year! }),
            );
            if (!seq || (!seq.exhausted && seq.next! <= row.sequence!))
              failure('corrupt_record', 'destination sequence high-water');
          }
          const value = {
            ...prepared.snapshot,
            settings: [{ ...prepared.snapshot.settings[0]! }],
            document_sequences: [...prepared.snapshot.document_sequences],
            audit_events: [...prepared.snapshot.audit_events],
          };
          mergeFloors(
            value,
            prior.map((row) => db.read('document_sequences', row)),
            options.floors,
            ops.newId,
            timestamp,
          );
          const settings = value.settings[0]!;
          settings.generation = generation;
          settings.ledgerRevision = nextRevision(
            Math.max(
              settings.ledgerRevision,
              current?.settings.ledgerRevision ?? 0,
            ),
          );
          settings.revision = nextRevision(settings.revision);
          settings.updatedAt = timestamp;
          settings.numberingLocked = !options.authoritative;
          value.audit_events.push({
            id: ops.newId(),
            v: 1,
            businessId: settings.businessId,
            phase: 'restore',
            subjectKind: 'settings',
            subjectId: settings.id,
            operationId,
            timestamp,
            effectiveDate: ops.today(value.businesses[0]!.timezone),
            requestDigest,
            result: { id: settings.id },
          });
          // All input records, graph relations and binary digests were checked
          // before opening this transaction. Recheck new identity/floor data.
          decode(schemas.settings, settings, 'restored settings');
          decode(
            schemas.audit_events,
            value.audit_events.at(-1),
            'restore audit',
          );
          for (const table of tableNames) await db.rows(table).clear();
          for (const table of tableNames) await addRows(table, value[table]);
          return { business: value.businesses[0]!, settings };
        });
        pending = undefined;
        return result;
      } catch (error) {
        if (
          !(error instanceof LedgerError) ||
          (error.code !== 'transaction' && error.code !== 'storage_unavailable')
        )
          throw error;
        // A failed acknowledgement can arrive after commit. Resolve it by reading the new generation.
        pending = undefined;
        const current = await ops.context().catch(() => undefined);
        if (current?.settings.generation === generation) return current;
        failure('stale_review', 'restore outcome');
      }
    },
    async recoverNumbering(rawDestination, confirmed, rawFloors) {
      const expected = decode(
        destinationSchema,
        rawDestination,
        'numbering destination',
      );
      const options = decode(
        optionsSchema,
        { confirmed, authoritative: true, floors: rawFloors },
        'numbering recovery',
      );
      const timestamp = ops.timestamp();
      const requestDigest = await digest({
        phase: 'recoverNumbering',
        expected,
        floors: options.floors,
      });
      await db.run(
        'rw',
        ['businesses', 'settings', 'document_sequences', 'audit_events'],
        async () => {
          const current = await activeContext();
          assertDestination(expected, destination(current));
          if (!current || !current.settings.numberingLocked)
            failure('invalid_state', 'numbering not locked');
          const value = emptySnapshot();
          value.businesses = [db.read('businesses', current.business)];
          value.document_sequences = (
            await db.rows('document_sequences').toArray()
          ).map((row) => db.read('document_sequences', row));
          mergeFloors(value, [], options.floors, ops.newId, timestamp);
          for (const row of value.document_sequences)
            await db.put('document_sequences', row);
          const settings = {
            ...current.settings,
            numberingLocked: false,
            generation: ops.newId(),
            revision: nextRevision(current.settings.revision),
            ledgerRevision: nextRevision(current.settings.ledgerRevision),
            updatedAt: timestamp,
          };
          await db.put('settings', settings);
          await db.add('audit_events', {
            id: ops.newId(),
            v: 1,
            businessId: settings.businessId,
            phase: 'recoverNumbering',
            subjectKind: 'settings',
            subjectId: settings.id,
            operationId: ops.newId(),
            timestamp,
            effectiveDate: ops.today(current.business.timezone),
            requestDigest,
            result: { id: settings.id },
          });
        },
      );
    },
  };
}
