import { z } from 'zod';
import type { LedgerPort } from '../../application/ledger';
import {
  sequenceAtFloor,
  validateSequence,
} from '../../domain/document-identity';
import type { DocumentKind } from '../../domain/document-identity';
import { commandSchema, created, edited } from './core';
import type { Operations } from './core';
import { failure } from './database';
import type { LedgerDatabase } from './database';
import { numberedKind, positive, year } from './schema';

export async function readSequence(
  db: LedgerDatabase,
  businessId: string,
  kind: DocumentKind,
  value: number,
) {
  const raw = await db
    .rows('document_sequences')
    .where('[businessId+kind+year]')
    .equals([businessId, kind, value])
    .first();
  return raw && db.owned('document_sequences', raw, businessId);
}

export function setSequenceFloor(
  ops: Operations,
  input: Parameters<LedgerPort['setSequenceFloor']>[0],
) {
  const { db } = ops;
  return ops.write(
    'floor',
    commandSchema.extend({
      kind: numberedKind,
      year,
      floor: positive,
      expectedRevision: z.int().min(-1).optional(),
    }),
    input,
    ['document_sequences'],
    async (request, cx) => {
      const previous = await readSequence(
        db,
        cx.business.id,
        request.kind,
        request.year,
      );
      if (
        request.expectedRevision !== undefined &&
        request.expectedRevision !== (previous?.revision ?? -1)
      )
        failure('stale_revision');
      if (previous && request.floor < previous.floor)
        failure('invalid_state', 'sequence floor can only increase');
      if (previous?.floor === request.floor)
        return {
          subject: 'sequence',
          result: { id: previous.id },
          unchanged: true,
        };
      if (previous?.exhausted) failure('sequence_exhausted');
      const now = cx.timestamp;
      const identity = previous
        ? edited(previous, now)
        : { ...created(cx), kind: request.kind, year: request.year };
      const { id, v, businessId, kind, year, revision, updatedAt } = identity;
      await db.put('document_sequences', {
        id,
        v,
        businessId,
        kind,
        year,
        revision,
        updatedAt,
        floor: validateSequence(request.floor),
        next: sequenceAtFloor(previous?.next, request.floor),
        exhausted: false,
      });
      return { subject: 'sequence', result: { id } };
    },
  );
}
