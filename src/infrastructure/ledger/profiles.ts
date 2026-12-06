import { z } from 'zod';
import type { LedgerPort } from '../../application/ledger';
import { canonicalEditable } from '../../domain/money';
import { normalizedName } from './directory';
import { prepareLogo } from './assets';
import {
  checkRevision,
  commandSchema,
  created,
  edited,
  expected,
  record,
  target,
} from './core';
import type { Mutation, Operations } from './core';
import { decode, failure } from './database';
import type { LedgerDatabase } from './database';
import {
  businessProfile,
  hash,
  positive,
  preferences,
  profile,
  rate,
  supported,
  text,
} from './schema';
import type { Row } from './schema';

export async function parties(
  db: LedgerDatabase,
  context: Pick<Mutation, 'business' | 'settings'>,
  customer: Row<'customers'>,
) {
  const { business, settings } = context;
  const {
    id,
    name,
    timezone,
    descriptor,
    banking,
    email,
    phone,
    address,
    logoId,
  } = business;
  if (logoId) {
    const logo = await db.getOwned('documents', logoId, business.id);
    if (logo.kind !== 'logo') failure('corrupt_record', 'business logo');
    if (!(await db.rows('document_blobs').where(':id').equals(logoId).count()))
      failure('corrupt_record', 'missing logo original');
  }
  return {
    issuer: {
      id,
      name,
      timezone,
      descriptor,
      banking,
      email,
      phone,
      address,
      logoId,
    },
    customer: {
      id: customer.id,
      name: customer.name,
      email: customer.email,
      phone: customer.phone,
      address: customer.address,
    },
    locale: settings.locale,
    footer: settings.footer,
  };
}

export function profiles(
  ops: Operations,
): Pick<
  LedgerPort,
  | 'updateBusiness'
  | 'updateSettings'
  | 'replaceLogo'
  | 'removeLogo'
  | 'updateAppearance'
  | 'saveCustomer'
  | 'saveService'
  | 'archiveCustomer'
  | 'archiveService'
> {
  const { db } = ops;
  const logoRequest = commandSchema.extend({
    ...expected,
    blob: z.instanceof(Blob),
    sourceName: text,
  });
  return {
    updateBusiness: (input) =>
      ops.write(
        'business',
        commandSchema.extend({ ...expected, value: businessProfile }),
        input,
        [],
        async ({ expectedRevision, value }, cx) => {
          checkRevision(cx.business, expectedRevision);
          const { id, v, createdAt, activeKey, logoId, revision } = cx.business;
          await db.put('businesses', {
            ...value,
            ...edited(
              {
                id,
                v,
                createdAt,
                activeKey,
                logoId,
                revision,
                updatedAt: cx.timestamp,
              },
              cx.timestamp,
            ),
          });
          return { subject: 'business', result: { id } };
        },
      ),
    updateSettings: (input) =>
      ops.write(
        'settings',
        commandSchema.extend({ ...expected, value: preferences }),
        input,
        [],
        async ({ expectedRevision, value }, cx) => {
          checkRevision(cx.settings, expectedRevision);
          const {
            id,
            v,
            businessId,
            generation,
            ledgerRevision,
            numberingLocked,
            createdAt,
            revision,
          } = cx.settings;
          await db.put('settings', {
            ...value,
            ...edited(
              {
                id,
                v,
                businessId,
                generation,
                ledgerRevision,
                numberingLocked,
                createdAt,
                revision,
                updatedAt: cx.timestamp,
              },
              cx.timestamp,
            ),
          });
          return { subject: 'settings', result: { id } };
        },
      ),
    updateAppearance: (input) =>
      ops.write(
        'appearance',
        commandSchema.extend({
          ...expected,
          appearance: preferences.shape.appearance,
        }),
        input,
        [],
        async ({ expectedRevision, appearance }, cx) => {
          checkRevision(cx.settings, expectedRevision);
          const result = { id: cx.settings.id };
          if (appearance === cx.settings.appearance)
            return { subject: 'settings', result, unchanged: true };
          await db.put('settings', {
            ...edited(cx.settings, cx.timestamp),
            appearance,
          });
          return { subject: 'settings', result };
        },
      ),
    removeLogo: (input) =>
      ops.write(
        'removeLogo',
        commandSchema.extend(expected),
        input,
        [],
        async ({ expectedRevision }, cx) => {
          checkRevision(cx.business, expectedRevision);
          const result = { id: cx.business.id };
          if (!cx.business.logoId)
            return { subject: 'logo', result, unchanged: true };
          await db.put('businesses', {
            ...edited(cx.business, cx.timestamp),
            logoId: undefined,
          });
          return { subject: 'logo', result };
        },
      ),
    replaceLogo: async (input) => {
      const { blob, ...command } = decode(logoRequest, input, 'logo');
      const { blob: original, ...prepared } = await prepareLogo(blob);
      const schema = logoRequest.omit({ blob: true }).extend({
        mime: z.enum(['image/png', 'image/jpeg', 'image/webp']),
        sha256: hash,
        byteLength: positive,
      });
      return ops.write(
        'logo',
        schema,
        { ...command, ...prepared },
        ['documents', 'document_blobs'],
        async (request, cx) => {
          checkRevision(cx.business, request.expectedRevision);
          const logo = created(cx);
          await db.add('documents', {
            ...logo,
            kind: 'logo',
            state: 'asset',
            mime: request.mime,
            sha256: request.sha256,
            byteLength: request.byteLength,
            sourceName: request.sourceName,
            artifact: 'original',
          });
          await db.add('document_blobs', {
            id: logo.id,
            v: 1,
            businessId: logo.businessId,
            blob: original,
          });
          await db.put('businesses', {
            ...edited(cx.business, cx.timestamp),
            logoId: logo.id,
          });
          return {
            subject: 'logo',
            result: { id: logo.id, documentId: logo.id },
          };
        },
      );
    },
    saveCustomer: (input) =>
      ops.write(
        'customer',
        commandSchema.extend({ record: record.optional(), value: profile }),
        input,
        ['customers'],
        async (request, cx) => {
          const common = await editIdentity('customers', request.record, cx);
          await db.put('customers', {
            ...common,
            ...request.value,
            searchName: normalizedName(request.value.name),
            visibility: 'active',
          });
          return { subject: 'customer', result: { id: common.id } };
        },
      ),
    saveService: (input) =>
      ops.write(
        'service',
        commandSchema.extend({
          record: record.optional(),
          value: z.strictObject({
            name: profile.shape.name,
            description: text,
            unitRate: rate,
            currencyCode: supported,
          }),
        }),
        input,
        ['services'],
        async (request, cx) => {
          const common = await editIdentity('services', request.record, cx);
          await db.put('services', {
            ...common,
            ...request.value,
            searchName: normalizedName(request.value.name),
            visibility: 'active',
            unitRate: canonicalEditable(request.value.unitRate),
          });
          return { subject: 'service', result: { id: common.id } };
        },
      ),
    archiveCustomer: (input) =>
      archive('customers', 'customer', 'archiveCustomer', input),
    archiveService: (input) =>
      archive('services', 'service', 'archiveService', input),
  };

  async function editIdentity(
    store: 'customers' | 'services',
    ref: z.infer<typeof record> | undefined,
    cx: Mutation,
  ) {
    if (!ref) return created(cx);
    const row = await db.getOwned(store, ref.id, cx.business.id);
    checkRevision(row, ref.expectedRevision);
    if (row.archivedAt) failure('invalid_state', 'archived profile');
    const { id, v, businessId, createdAt, revision, updatedAt } = row;
    return edited(
      { id, v, businessId, createdAt, revision, updatedAt },
      cx.timestamp,
    );
  }

  function archive(
    store: 'customers' | 'services',
    subject: 'customer' | 'service',
    phase: 'archiveCustomer' | 'archiveService',
    input: unknown,
  ) {
    return ops.write(
      phase,
      commandSchema.extend({ ...target, ...expected }),
      input,
      [store],
      async (request, cx) => {
        const row = await db.getOwned(store, request.id, cx.business.id);
        checkRevision(row, request.expectedRevision);
        if (row.archivedAt)
          return { subject, result: { id: row.id }, unchanged: true };
        const archivedAt = cx.timestamp;
        if (store === 'customers') {
          const current = db.read('customers', row);
          await db.put('customers', {
            ...edited(current, archivedAt),
            archivedAt,
            visibility: 'archived',
          });
        } else {
          const current = db.read('services', row);
          await db.put('services', {
            ...edited(current, archivedAt),
            archivedAt,
            visibility: 'archived',
          });
        }
        return { subject, result: { id: row.id } };
      },
    );
  }
}
