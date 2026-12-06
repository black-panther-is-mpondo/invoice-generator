import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Dexie from 'dexie';
import type {
  Command,
  ConfirmPayment,
  DraftInput,
  LedgerContext,
  OperationResult,
} from '../../application/ledger';
import { canonicalJson, Operations, sha256 } from './core';
import { LedgerDatabase } from './database';
import { connectLedger, createLedger } from './index';
import { stores } from './schema';
import type { Row, Store } from './schema';
import {
  estimateStorage,
  isStoragePersisted,
  requestStoragePersistence,
} from './storage-capabilities';

const uid = (number: number) =>
  `00000000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`;
const pdf = () =>
  new Blob(['%PDF-1.7\nfictional adapter fixture'], {
    type: 'application/pdf',
  });
function raster(width = 1, height = 1) {
  const data = new Uint8Array(33);
  const view = new DataView(data.buffer);
  [0x89504e47, 0x0d0a1a0a, 13, 0x49484452, width, height].forEach((word, i) =>
    view.setUint32(i * 4, word),
  );
  return new Blob([data], { type: 'image/png' });
}

describe('local ledger over fake IndexedDB', () => {
  let indexedDB: IDBFactory;
  let db: LedgerDatabase;
  let adapter: ReturnType<typeof connectLedger>;
  let other: typeof adapter;
  let identity: LedgerContext;
  let customerId: string;
  let counter: number;
  let now: Date;
  let name: string;

  const key = () => uid(++counter);
  function command(): Command {
    return {
      businessId: identity.business.id,
      generation: identity.settings.generation,
      operationId: key(),
    };
  }
  const scope = () => ({ businessId: identity.business.id });
  function draftValue(patch: Partial<DraftInput> = {}): DraftInput {
    return {
      customerId,
      currencyCode: 'ZAR',
      origin: { kind: 'standard' },
      lines: [{ description: 'Proofreading', quantity: '1', unitRate: '120' }],
      discount: { kind: 'none' },
      issueDate: '2026-05-01',
      ...patch,
    };
  }
  async function draft(patch?: Partial<DraftInput>) {
    return (await adapter.saveDraft({ ...command(), value: draftValue(patch) }))
      .id;
  }
  async function reserve(id: string, expectedRevision = 0) {
    return adapter.reserveInvoice({
      ...command(),
      ...(await adapter.reviewInvoice(scope(), id)),
      expectedRevision,
    });
  }
  async function finalise(outcome: OperationResult, blob = pdf()) {
    return adapter.finalise({
      ...command(),
      id: outcome.documentId!,
      expectedRevision: 0,
      blob,
      payloadVersion: 1,
    });
  }
  async function issued(patch?: Partial<DraftInput>) {
    const reservation = await reserve(await draft(patch));
    await finalise(reservation);
    return reservation;
  }
  function payment(
    invoiceId?: string,
    patch: Partial<ConfirmPayment> = {},
  ): ConfirmPayment {
    return {
      ...command(),
      customerId,
      currencyCode: 'ZAR',
      amount: '120.00',
      receivedDate: '2026-05-01',
      confirmed: true,
      method: 'Transfer',
      allocation: invoiceId
        ? {
            kind: 'allocated',
            targets: [
              {
                kind: 'invoice',
                invoiceId,
                amount: '120',
                expectedRevision: 2,
              },
            ],
          }
        : { kind: 'standalone', purpose: 'Fictional support' },
      ...patch,
    };
  }
  async function plan(
    patch: {
      start?: string;
      cadence?: 'weekly' | 'monthly';
      end?: string;
    } = {},
  ) {
    return (
      await adapter.createPlan({
        ...command(),
        value: {
          customerId,
          description: 'Editing',
          currencyCode: 'ZAR',
          cadence: 'monthly',
          start: '2026-04-01',
          due: { kind: 'fixed_day', day: patch.cadence === 'weekly' ? 5 : 8 },
          initialCharge: '60',
          ...patch,
        },
      })
    ).id;
  }
  async function counts() {
    return Object.fromEntries(
      await Promise.all(
        (Object.keys(stores) as Store[]).map(async (store) => [
          store,
          await db.rows(store).count(),
        ]),
      ),
    );
  }
  async function rollbackAt(
    store: Store,
    run: () => Promise<unknown>,
    type: 'creating' | 'updating' = 'creating',
    quota = false,
  ) {
    const before = await counts();
    const { settings } = (await adapter.context())!;
    const failWrite = () => {
      throw new DOMException(
        'simulated failure',
        quota ? 'QuotaExceededError' : 'AbortError',
      );
    };
    const hook = db.rows(store).hook(type);
    hook.subscribe(failWrite);
    try {
      await expect(run()).rejects.toMatchObject({
        code: quota ? 'quota' : 'transaction',
      });
    } finally {
      hook.unsubscribe(failWrite);
    }
    expect(await counts()).toEqual(before);
    expect((await adapter.context())!.settings).toEqual(settings);
  }

  beforeEach(async () => {
    counter = 0;
    now = new Date('2026-05-04T22:30:00.000Z');
    indexedDB = new IDBFactory();
    name = `ledger-fixture-${crypto.randomUUID()}`;
    const options = {
      name,
      indexedDB,
      IDBKeyRange,
      clock: () => now,
      newId: key,
    };
    db = new LedgerDatabase(options);
    adapter = connectLedger(new Operations(options, db));
    other = connectLedger(new Operations(options));
    await Promise.all([adapter.open(), other.open()]);
    identity = await adapter.bootstrap({
      profile: { name: 'Example Studio', timezone: 'Africa/Johannesburg' },
    });
    customerId = (
      await adapter.saveCustomer({
        ...command(),
        value: { name: 'Fictional Client' },
      })
    ).id;
  });

  afterEach(async () => {
    adapter.close();
    other.close();
    await db.delete();
  });

  it('opens a v1 schema with all stores and reuses the one active business', async () => {
    expect(db.verno).toBe(1);
    expect(db.tables.map((table) => table.name).sort()).toEqual(
      Object.keys(stores).sort(),
    );
    const [first, second] = await Promise.all([
      adapter.bootstrap({ profile: { name: 'Other', timezone: 'Etc/UTC' } }),
      other.bootstrap({
        profile: { name: 'Third', timezone: 'America/New_York' },
      }),
    ]);
    expect(first).toEqual(second);
    expect(second.business.id).toBe(identity.business.id);
    expect(first.settings).toMatchObject({
      currencyCode: 'ZAR',
      locale: 'en-ZA',
      termDays: 2,
      appearance: 'system',
      ledgerRevision: 2,
    });
    expect(await db.rows('audit_events').count()).toBe(2);
    adapter.close();
    await expect(adapter.context()).rejects.toMatchObject({
      code: 'storage_unavailable',
    });
    await adapter.open();
    expect((await adapter.context())!.business.name).toBe('Example Studio');
    await expect(
      adapter.bootstrap({ profile: { name: 'Invalid', timezone: '+01:00' } }),
    ).rejects.toMatchObject({ code: 'validation' });
  });

  it('creates and selects the same business during concurrent first bootstrap and rolls back a failed bootstrap', async () => {
    const options = {
      name: `${name}-fresh`,
      indexedDB,
      IDBKeyRange,
      clock: () => now,
      newId: key,
    };
    const fresh = new LedgerDatabase(options);
    const one = connectLedger(new Operations(options, fresh));
    const two = connectLedger(new Operations(options));
    await Promise.all([one.open(), two.open()]);
    try {
      const abort = () => {
        throw new DOMException('simulated failure', 'AbortError');
      };
      const hook = fresh.rows('audit_events').hook('creating');
      hook.subscribe(abort);
      const bootstrap = {
        profile: { name: 'Independent Studio', timezone: 'UTC' },
        locale: 'en-GB',
      };
      await expect(one.bootstrap(bootstrap)).rejects.toMatchObject({
        code: 'transaction',
      });
      hook.unsubscribe(abort);
      expect(await one.context()).toBeUndefined();
      const [a, b] = await Promise.all([
        one.bootstrap(bootstrap),
        two.bootstrap({ ...bootstrap, locale: 'en-US' }),
      ]);
      expect(a.business).toEqual(b.business);
      expect(a.settings).toEqual(b.settings);
      expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
      expect(a.settings.ledgerRevision).toBe(1);
      expect(await fresh.rows('businesses').count()).toBe(1);
      expect(await fresh.rows('settings').count()).toBe(1);
      const foreign = (
        await adapter.saveCustomer({
          ...command(),
          value: { name: 'Independent check' },
        })
      ).id;
      await expect(
        one.customer({ businessId: a.business.id }, foreign),
      ).rejects.toMatchObject({ code: 'not_found' });
      const independentScope = { businessId: a.business.id };
      const independentCommand = {
        ...independentScope,
        generation: a.settings.generation,
      };
      const client = await one.saveCustomer({
        ...independentCommand,
        operationId: key(),
        value: { name: 'Separate client' },
      });
      await reserve(await draft());
      const localDraft = await one.saveDraft({
        ...independentCommand,
        operationId: key(),
        value: draftValue({ customerId: client.id }),
      });
      const localNumber = await one.reserveInvoice({
        ...independentCommand,
        operationId: key(),
        ...(await one.reviewInvoice(independentScope, localDraft.id)),
      });
      expect(
        (await one.document(independentScope, localNumber.documentId!))
          .identifier,
      ).toBe('inv_2026_001_separate_client');
      expect((await adapter.sequence(scope(), 'invoice', 2026))?.next).toBe(2);
    } finally {
      one.close();
      two.close();
      await fresh.delete();
    }
  });

  it('updates profiles and settings, allows repeated names and retains archived records', async () => {
    const customer = await adapter.saveCustomer({
      ...command(),
      value: { name: 'Fictional Client', phone: '000 000 0000' },
    });
    const service = await adapter.saveService({
      ...command(),
      value: {
        name: 'Editing',
        description: 'Proofreading',
        unitRate: '2.4000',
        currencyCode: 'ZAR',
      },
    });
    const revised = await adapter.saveService({
      ...command(),
      record: { id: service.id, expectedRevision: 0 },
      value: {
        name: 'Editing',
        description: 'Review',
        unitRate: '3.10',
        currencyCode: 'ZAR',
      },
    });
    expect(await adapter.service(scope(), revised.id)).toMatchObject({
      unitRate: '3.1',
      revision: 1,
    });
    await adapter.archiveService({
      ...command(),
      id: revised.id,
      expectedRevision: 1,
    });
    await adapter.archiveCustomer({
      ...command(),
      id: customer.id,
      expectedRevision: 0,
    });
    expect((await adapter.customer(scope(), customer.id)).archivedAt).toBe(
      now.toISOString(),
    );
    await expect(draft({ customerId: customer.id })).rejects.toMatchObject({
      code: 'invalid_state',
    });
    await expect(
      draft({
        lines: [
          {
            description: 'Archived',
            quantity: '1',
            unitRate: '3',
            serviceId: service.id,
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'invalid_state' });
    const settings = {
      ...command(),
      expectedRevision: 0,
      value: {
        locale: 'en-GB',
        currencyCode: 'GBP',
        termDays: 5,
        appearance: 'dark' as const,
      },
    };
    await adapter.updateSettings(settings);
    await other.updateSettings(settings);
    expect((await adapter.context())!.settings).toMatchObject({
      currencyCode: 'GBP',
      termDays: 5,
      appearance: 'dark',
      revision: 1,
    });
    await expect(
      adapter.updateSettings({ ...settings, operationId: key() }),
    ).rejects.toMatchObject({ code: 'stale_revision' });
    await expect(
      adapter.updateSettings({ ...settings, generation: key() }),
    ).rejects.toMatchObject({ code: 'stale_generation' });
    await adapter.updateBusiness({
      ...command(),
      expectedRevision: 0,
      value: { name: 'Revised', timezone: 'Africa/Johannesburg' },
    });
    expect((await adapter.context())!.business).toMatchObject({
      name: 'Revised',
      revision: 1,
    });
  });

  it('saves exact ordered lines, rolls back replacement, and duplicates only editable data', async () => {
    const lines = ['A', 'B'].map((description) => ({
      description,
      quantity: '1',
      unitRate: '0.335',
    }));
    const id = await draft({ lines });
    const initial = await adapter.invoice(scope(), id);
    expect(initial.calculation.total).toBe('0.68');
    expect(initial.lines).toMatchObject(lines);
    const update = {
      ...command(),
      record: { id, expectedRevision: 0 },
      value: draftValue(),
    };
    await rollbackAt('invoice_items', () => adapter.saveDraft(update));
    expect(await adapter.invoice(scope(), id)).toEqual(initial);
    await adapter.saveDraft(update);
    await expect(
      other.saveDraft({ ...update, operationId: key() }),
    ).rejects.toMatchObject({ code: 'stale_revision' });
    const reservation = await reserve(id, 1);
    await finalise(reservation);
    await expect(
      adapter.saveDraft({
        ...update,
        operationId: key(),
        record: { id, expectedRevision: 3 },
      }),
    ).rejects.toMatchObject({ code: 'invalid_state' });
    const duplicate = await adapter.duplicateDraft({
      ...command(),
      id,
      expectedRevision: 3,
    });
    const { invoice } = await adapter.invoice(scope(), duplicate.id);
    expect(invoice).toMatchObject({
      state: 'draft',
      origin: { kind: 'standard' },
      issueDate: '2026-05-05',
    });
    expect(invoice.documentId).toBeUndefined();
    expect(invoice.payload).toBeUndefined();
    expect(await db.rows('payments').count()).toBe(0);
  });

  it('claims distinct numbers across connections and commits a same-key retry only once across reopen', async () => {
    const [first, second] = await Promise.all([draft(), draft()]);
    const request = {
      ...command(),
      ...(await adapter.reviewInvoice(scope(), first)),
    };
    const secondRequest = {
      ...command(),
      ...(await other.reviewInvoice(scope(), second)),
    };
    const [a, again, b] = await Promise.all([
      adapter.reserveInvoice(request),
      other.reserveInvoice(request),
      other.reserveInvoice(secondRequest),
    ]);
    expect(a).toEqual(again);
    const metadata = await adapter.pending(scope(), { limit: 1 });
    expect(metadata).toHaveLength(1);
    expect(
      await adapter.pending(scope(), { after: metadata[0]!.id }),
    ).toHaveLength(1);
    const identifiers = await Promise.all(
      [a, b].map(({ documentId }) => adapter.document(scope(), documentId!)),
    );
    expect(new Set(identifiers.map((row) => row.identifier))).toEqual(
      new Set([
        'inv_2026_001_fictional_client',
        'inv_2026_002_fictional_client',
      ]),
    );
    expect((await adapter.sequence(scope(), 'invoice', 2026))?.next).toBe(3);
    expect(await adapter.sequence(scope(), 'receipt', 2026)).toBeUndefined();
    other.close();
    await other.open();
    expect(await other.reserveInvoice(request)).toEqual(a);
    expect(await adapter.audit(scope(), request.operationId)).toHaveLength(1);
    await expect(
      other.reserveInvoice({ ...request, id: second }),
    ).rejects.toMatchObject({ code: 'idempotency_mismatch' });
    await expect(
      other.reserveInvoice({ ...request, operationId: key() }),
    ).rejects.toMatchObject({ code: 'stale_revision' });
  });

  it('rejects replay from a prior ledger generation and aborts mutations at revision exhaustion', async () => {
    const request = { ...command(), value: { name: 'Retry fixture' } };
    const applied = await adapter.saveCustomer(request);
    const settings = (await db.rows('settings').get(identity.settings.id))!;
    const generation = key();
    await db.rows('settings').put({ ...settings, generation });
    await expect(other.saveCustomer(request)).rejects.toMatchObject({
      code: 'stale_generation',
    });
    await expect(
      other.saveCustomer({ ...request, generation }),
    ).rejects.toMatchObject({ code: 'stale_generation' });
    expect((await adapter.customer(scope(), applied.id)).name).toBe(
      'Retry fixture',
    );
    const exhausted = {
      ...settings,
      generation,
      ledgerRevision: Number.MAX_SAFE_INTEGER,
    };
    await db.rows('settings').put(exhausted);
    const before = await counts();
    await expect(
      adapter.saveCustomer({ ...request, generation, operationId: key() }),
    ).rejects.toMatchObject({
      code: 'invalid_state',
      detail: 'revision exhausted',
    });
    expect(await counts()).toEqual(before);
    expect((await adapter.context())!.settings).toEqual(exhausted);
  });

  it('rejects changed inherited terms and accepts explicit terms across a settings edit', async () => {
    const inheritedId = await draft({ terms: { kind: 'calendar_days' } });
    const explicitId = await draft({
      terms: { kind: 'explicit', dueDate: '2026-05-07' },
    });
    const inherited = {
      ...command(),
      ...(await adapter.reviewInvoice(scope(), inheritedId)),
    };
    const explicit = {
      ...command(),
      ...(await adapter.reviewInvoice(scope(), explicitId)),
    };
    expect(inherited.review).toMatchObject({
      dueDate: '2026-05-03',
      revisions: { settings: 0 },
    });
    expect(explicit.review.revisions).toEqual({});
    await other.updateSettings({
      ...command(),
      expectedRevision: 0,
      value: {
        currencyCode: 'ZAR',
        locale: 'en-ZA',
        termDays: 10,
        appearance: 'system',
      },
    });
    const before = await counts();
    const originalContext = await adapter.context();
    const originalDraft = await db.rows('invoices').get(inheritedId);
    await expect(adapter.reserveInvoice(inherited)).rejects.toMatchObject({
      code: 'stale_review',
    });
    expect(await counts()).toEqual(before);
    expect(await adapter.context()).toEqual(originalContext);
    expect(await db.rows('invoices').get(inheritedId)).toEqual(originalDraft);
    expect(await adapter.audit(scope(), inherited.operationId)).toEqual([]);
    expect(await adapter.sequence(scope(), 'invoice', 2026)).toBeUndefined();
    const fresh = {
      ...inherited,
      ...(await adapter.reviewInvoice(scope(), inheritedId)),
    };
    expect(fresh.review).toMatchObject({
      dueDate: '2026-05-11',
      revisions: { settings: 1 },
    });
    await expect(
      adapter.reserveInvoice({
        ...fresh,
        review: { ...fresh.review, total: '100.00' },
      }),
    ).rejects.toMatchObject({ code: 'stale_review' });
    const result = await adapter.reserveInvoice(fresh);
    expect(
      (await adapter.document(scope(), result.documentId!)).identifier,
    ).toContain('_001_');
    expect(
      (await adapter.invoice(scope(), inheritedId)).invoice.payload?.dueDate,
    ).toBe('2026-05-11');
    await expect(other.reserveInvoice(inherited)).rejects.toMatchObject({
      code: 'idempotency_mismatch',
    });
    await adapter.reserveInvoice(explicit);
    expect(
      (await adapter.invoice(scope(), explicitId)).invoice.payload?.dueDate,
    ).toBe('2026-05-07');
  });

  it('rejects a changed recurring charge and rolls back a renewed reservation after materialising its period', async () => {
    const planId = await plan({ start: '2026-06-01' });
    const id = await draft({
      origin: { kind: 'recurring', planId, periodIndex: 1 },
      lines: [],
    });
    const request = {
      ...command(),
      ...(await adapter.reviewInvoice(scope(), id)),
    };
    expect(request.review).toMatchObject({
      total: '60.00',
      dueDate: '2026-07-08',
      revisions: { plan: 0 },
    });
    expect(await adapter.periods(scope(), planId)).toEqual([]);
    await other.changePlanPrice({
      ...command(),
      id: planId,
      expectedRevision: 0,
      today: '2026-05-05',
      effectiveFrom: '2026-07-01',
      amount: '75',
    });
    const before = await counts();
    const context = await adapter.context();
    await expect(adapter.reserveInvoice(request)).rejects.toMatchObject({
      code: 'stale_review',
    });
    expect(await counts()).toEqual(before);
    expect(await adapter.context()).toEqual(context);
    const fresh = { ...request, ...(await adapter.reviewInvoice(scope(), id)) };
    expect(fresh.review).toMatchObject({
      total: '75.00',
      dueDate: '2026-07-08',
      revisions: { plan: 1 },
    });
    await rollbackAt('audit_events', () => adapter.reserveInvoice(fresh));
    expect(await adapter.periods(scope(), planId)).toEqual([]);
    expect(await adapter.sequence(scope(), 'invoice', 2026)).toBeUndefined();
    expect((await adapter.invoice(scope(), id)).invoice).toMatchObject({
      state: 'draft',
      revision: 0,
    });
    const result = await adapter.reserveInvoice(fresh);
    expect(await other.reserveInvoice(fresh)).toEqual(result);
    expect(
      (await adapter.document(scope(), result.documentId!)).identifier,
    ).toContain('_001_');
    expect((await adapter.invoice(scope(), id)).invoice.payload).toMatchObject({
      total: '75.00',
      dueDate: '2026-07-08',
    });
    expect(await adapter.periods(scope(), planId)).toMatchObject([
      { amount: '75.00', invoiceId: id },
    ]);
  });

  it('serialises a reviewed recurring reservation racing a price change across connections', async () => {
    const planId = await plan({ start: '2026-06-01' });
    const id = await draft({
      origin: { kind: 'recurring', planId, periodIndex: 1 },
      lines: [],
    });
    const reservation = {
      ...command(),
      ...(await adapter.reviewInvoice(scope(), id)),
    };
    const price = {
      ...command(),
      id: planId,
      expectedRevision: 0,
      today: '2026-05-05',
      effectiveFrom: '2026-07-01',
      amount: '75',
    };
    const [claim, edit] = await Promise.allSettled([
      adapter.reserveInvoice(reservation),
      other.changePlanPrice(price),
    ]);
    if (claim.status === 'fulfilled') {
      expect(edit).toMatchObject({
        status: 'rejected',
        reason: { detail: 'frozen_period' },
      });
      expect((await other.invoice(scope(), id)).invoice.payload?.total).toBe(
        '60.00',
      );
      expect((await other.sequence(scope(), 'invoice', 2026))?.next).toBe(2);
    } else {
      expect(edit.status).toBe('fulfilled');
      expect(claim.reason).toMatchObject({ code: 'stale_review' });
      expect(await other.sequence(scope(), 'invoice', 2026)).toBeUndefined();
      expect(await other.periods(scope(), planId)).toEqual([]);
      expect(await other.audit(scope(), reservation.operationId)).toEqual([]);
    }
  });

  it('recovers a matching legacy reservation result without authorising a new unreviewed reservation', async () => {
    const id = await draft();
    const review = await adapter.reviewInvoice(scope(), id);
    const legacy = { ...command(), id, expectedRevision: 0 };
    const reserve = (input: typeof legacy) =>
      other.reserveInvoice(input as Parameters<typeof other.reserveInvoice>[0]);
    await expect(reserve(legacy)).rejects.toMatchObject({
      code: 'validation',
      detail: 'invoice review required',
    });
    const result = await adapter.reserveInvoice({ ...legacy, ...review });
    const marker = (await db
      .rows('operation_results')
      .where('[businessId+operationId+phase]')
      .equals([legacy.businessId, legacy.operationId, 'reserveInvoice'])
      .first())!;
    const digest = await sha256(
      new TextEncoder().encode(
        canonicalJson({ phase: 'reserveInvoice', input: legacy }),
      ),
    );
    await db
      .rows('operation_results')
      .put({ ...marker, requestDigest: digest });
    const before = await counts();
    expect(await reserve(legacy)).toEqual(result);
    expect(await counts()).toEqual(before);
  });

  it('applies floors, rolls back aborted claims, retains voids and represents exhaustion explicitly', async () => {
    await adapter.setSequenceFloor({
      ...command(),
      kind: 'invoice',
      year: 2026,
      floor: 1000,
    });
    await expect(
      adapter.setSequenceFloor({
        ...command(),
        kind: 'invoice',
        year: 2026,
        floor: 999,
      }),
    ).rejects.toMatchObject({ code: 'invalid_state' });
    const id = await draft();
    await rollbackAt('documents', () => reserve(id));
    expect((await adapter.sequence(scope(), 'invoice', 2026))?.next).toBe(1000);
    const claimed = await reserve(id);
    expect(
      (await adapter.document(scope(), claimed.documentId!)).identifier,
    ).toContain('_1000_');
    await adapter.voidInvoice({
      ...command(),
      id,
      expectedRevision: 1,
      reason: 'Render abandoned',
    });
    await expect(finalise(claimed)).rejects.toMatchObject({
      code: 'stale_revision',
    });
    expect((await adapter.document(scope(), claimed.documentId!)).state).toBe(
      'void',
    );
    await adapter.setSequenceFloor({
      ...command(),
      kind: 'invoice',
      year: 2026,
      floor: Number.MAX_SAFE_INTEGER,
    });
    const last = await reserve(await draft());
    expect(
      (await adapter.document(scope(), last.documentId!)).identifier,
    ).toContain(String(Number.MAX_SAFE_INTEGER));
    const row = await adapter.sequence(scope(), 'invoice', 2026);
    expect(row?.exhausted).toBe(true);
    expect(row?.next).toBeUndefined();
    await expect(reserve(await draft())).rejects.toMatchObject({
      code: 'sequence_exhausted',
    });
    const nextYear = await reserve(await draft({ issueDate: '2027-01-01' }));
    expect(
      (await adapter.document(scope(), nextYear.documentId!)).identifier,
    ).toContain('inv_2027_001');
    expect((await adapter.sequence(scope(), 'invoice', 2027))?.next).toBe(2);
  });

  it('keeps original bytes and frozen profiles across write failure, reload, logo replacement, removal and cancellation', async () => {
    const logo = await adapter.replaceLogo({
      ...command(),
      expectedRevision: 0,
      blob: raster(),
      sourceName: 'fictional.png',
    });
    const reservation = await reserve(await draft());
    const frozen = (await adapter.invoice(scope(), reservation.id)).invoice
      .payload;
    expect(frozen).toMatchObject({
      issuer: { name: 'Example Studio', logoId: logo.id },
      dueDate: '2026-05-03',
      total: '120.00',
    });
    const bytes = pdf();
    const digest = await sha256(await bytes.arrayBuffer());
    await rollbackAt(
      'documents',
      () => finalise(reservation, bytes),
      'updating',
      true,
    );
    expect((await adapter.pending(scope())).map((row) => row.id)).toContain(
      reservation.documentId,
    );
    await expect(
      adapter.original(scope(), reservation.documentId!),
    ).rejects.toMatchObject({ code: 'invalid_state' });
    const finish = {
      ...command(),
      id: reservation.documentId!,
      expectedRevision: 0,
      payloadVersion: 1 as const,
      blob: bytes,
      sha256: digest,
    };
    const committed = await adapter.finalise(finish);
    const retry = await other.finalise(finish);
    expect(retry.original.metadata).toEqual(committed.original.metadata);
    expect(await retry.original.blob.text()).toBe(await bytes.text());
    await expect(
      adapter.finalise({ ...finish, sha256: '0'.repeat(64) }),
    ).rejects.toMatchObject({ code: 'validation' });
    await expect(
      adapter.finalise({
        ...finish,
        sha256: undefined,
        blob: new Blob(['%PDF-different'], { type: 'application/pdf' }),
      }),
    ).rejects.toMatchObject({ code: 'idempotency_mismatch' });
    const replacement = await adapter.replaceLogo({
      ...command(),
      expectedRevision: 1,
      blob: raster(2),
      sourceName: 'replacement.png',
    });
    await expect(
      adapter.replaceLogo({
        ...command(),
        expectedRevision: 2,
        blob: raster(5000),
        sourceName: 'oversize.png',
      }),
    ).rejects.toMatchObject({ code: 'validation' });
    await adapter.updateBusiness({
      ...command(),
      expectedRevision: 2,
      value: { name: 'Changed', timezone: 'Africa/Johannesburg' },
    });
    const remove = { ...command(), expectedRevision: 3 };
    const removed = await adapter.removeLogo(remove);
    expect(await other.removeLogo(remove)).toEqual(removed);
    expect((await adapter.context())?.business.logoId).toBeUndefined();
    expect((await adapter.original(scope(), replacement.id)).blob.size).toBe(
      33,
    );
    const noOp = { ...command(), expectedRevision: 4 };
    await adapter.removeLogo(noOp);
    expect(await adapter.audit(scope(), noOp.operationId)).toHaveLength(0);
    await adapter.cancelInvoice({
      ...command(),
      id: reservation.id,
      expectedRevision: 2,
      effectiveDate: '2026-05-05',
      reason: 'Cancelled by client',
    });
    adapter.close();
    await adapter.open();
    expect(
      (await adapter.invoice(scope(), reservation.id)).invoice.payload,
    ).toEqual(frozen);
    const original = await adapter.original(scope(), reservation.documentId!);
    expect(original.metadata).toMatchObject({
      sha256: digest,
      state: 'cancelled',
    });
    expect(await original.blob.text()).toBe(await bytes.text());
    expect((await adapter.original(scope(), logo.id)).blob.size).toBe(33);
  });

  it('allows only one finalise or void transition and only reads Blobs for an original lookup', async () => {
    const reservation = await reserve(await draft());
    const raw = db.rows('document_blobs');
    const didRead = vi.fn();
    raw.hook('reading', didRead);
    await adapter.pending(scope());
    await adapter.document(scope(), reservation.documentId!);
    expect(didRead).not.toHaveBeenCalled();
    const outcomes = await Promise.allSettled([
      finalise(reservation),
      other.voidInvoice({
        ...command(),
        id: reservation.id,
        expectedRevision: 1,
        reason: 'Fictional correction',
      }),
    ]);
    expect(
      outcomes.filter((outcome) => outcome.status === 'fulfilled'),
    ).toHaveLength(1);
    const metadata = await adapter.document(scope(), reservation.documentId!);
    if (metadata.state === 'void') {
      expect(await raw.count()).toBe(0);
      await expect(finalise(reservation)).rejects.toMatchObject({
        code: 'stale_revision',
      });
    } else {
      expect(metadata.state).toBe('issued');
      didRead.mockClear();
      await adapter.original(scope(), metadata.id);
      expect(didRead).toHaveBeenCalledTimes(1);
    }
    raw.hook('reading').unsubscribe(didRead);
  });

  it('validates supported raster headers and rejects unusable binary assets', async () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xc0, 0, 8, 8, 0, 1, 0, 1, 0, 0xff, 0xd9,
    ]);
    const webp = new Uint8Array(30);
    const view = new DataView(webp.buffer);
    view.setUint32(0, 0x52494646);
    view.setUint32(4, 22, true);
    view.setUint32(8, 0x57454250);
    view.setUint32(12, 0x56503858);
    view.setUint32(16, 10, true);
    const first = await adapter.replaceLogo({
      ...command(),
      expectedRevision: 0,
      sourceName: 'fixture.jpg',
      blob: new Blob([jpeg], { type: 'image/jpeg' }),
    });
    const second = await adapter.replaceLogo({
      ...command(),
      expectedRevision: 1,
      sourceName: 'fixture.webp',
      blob: new Blob([webp], { type: 'image/webp' }),
    });
    expect((await adapter.original(scope(), first.id)).metadata.mime).toBe(
      'image/jpeg',
    );
    expect((await adapter.original(scope(), second.id)).metadata.mime).toBe(
      'image/webp',
    );
    for (const blob of [
      new Blob(['<svg/>'], { type: 'image/svg+xml' }),
      new Blob([jpeg], { type: 'image/png' }),
      new Blob([webp.slice(0, 10)], { type: 'image/webp' }),
      new Blob([jpeg.slice(0, -1)], { type: 'image/jpeg' }),
      new Blob([], { type: 'image/png' }),
    ]) {
      await expect(
        adapter.replaceLogo({
          ...command(),
          expectedRevision: 2,
          sourceName: 'invalid',
          blob,
        }),
      ).rejects.toMatchObject({ code: 'validation' });
    }
    const draft = await reserve(
      await adapter
        .saveDraft({ ...command(), value: draftValue() })
        .then((outcome) => outcome.id),
    );
    await expect(
      finalise(draft, new Blob(['wrong'], { type: 'application/pdf' })),
    ).rejects.toMatchObject({ code: 'validation' });
    await expect(
      finalise(draft, new Blob(['%PDF-1.7'], { type: 'text/plain' })),
    ).rejects.toMatchObject({ code: 'validation' });
    expect((await adapter.document(scope(), draft.documentId!)).state).toBe(
      'pending_pdf',
    );
  });

  it('allows one exact settlement, reserves a single receipt, preserves that original after one compensation', async () => {
    const invoice = await issued();
    await expect(
      adapter.confirmPayment(payment(invoice.id, { amount: '119.99' })),
    ).rejects.toMatchObject({ code: 'validation' });
    await expect(
      adapter.confirmPayment(payment(invoice.id, { amount: '120.001' })),
    ).rejects.toMatchObject({ code: 'validation' });
    await expect(
      adapter.confirmPayment(payment(invoice.id, { currencyCode: 'USD' })),
    ).rejects.toMatchObject({ code: 'validation' });
    await expect(
      adapter.confirmPayment(
        payment(invoice.id, { receivedDate: '2026-05-06' }),
      ),
    ).rejects.toMatchObject({ code: 'validation' });
    const request = payment(invoice.id);
    await rollbackAt('audit_events', () => adapter.confirmPayment(request));
    expect(
      (await adapter.invoice(scope(), invoice.id)).invoice.activeAllocationId,
    ).toBeUndefined();
    const race = await Promise.allSettled([
      adapter.confirmPayment(request),
      other.confirmPayment(payment(invoice.id)),
    ]);
    const successful = race.filter((result) => result.status === 'fulfilled');
    expect(successful).toHaveLength(1);
    const [winner] = successful;
    expect(winner?.status).toBe('fulfilled');
    if (!winner) throw new Error('Missing settlement');
    const paid = winner.value;
    expect((await adapter.payment(scope(), paid.id)).allocations).toHaveLength(
      1,
    );
    expect(await db.rows('receipts').count()).toBe(0);
    await expect(
      adapter.cancelInvoice({
        ...command(),
        id: invoice.id,
        expectedRevision: 3,
        effectiveDate: '2026-05-04',
        reason: 'Correction',
      }),
    ).rejects.toMatchObject({ code: 'invalid_state' });
    const [a, b] = await Promise.all([
      adapter.reserveReceipt({ ...command(), paymentId: paid.id }),
      other.reserveReceipt({ ...command(), paymentId: paid.id }),
    ]);
    expect(a).toEqual(b);
    expect(await adapter.receipt(scope(), a.id)).toMatchObject({
      payload: {
        receiptDate: '2026-05-05',
        receivedDate: '2026-05-01',
        amount: '120.00',
        allocations: [{ identifier: 'inv_2026_001_fictional_client' }],
      },
    });
    await finalise(a);
    const reverse = {
      ...command(),
      paymentId: paid.id,
      today: '2026-05-05',
      effectiveDate: '2026-05-02',
      reason: 'Corrected transfer',
    };
    await expect(
      adapter.reversePayment({ ...reverse, effectiveDate: '2026-04-30' }),
    ).rejects.toMatchObject({ code: 'validation' });
    await expect(
      adapter.reversePayment({ ...reverse, effectiveDate: '2026-05-06' }),
    ).rejects.toMatchObject({ code: 'validation' });
    await rollbackAt('audit_events', () => adapter.reversePayment(reverse));
    const reversals = await Promise.allSettled([
      adapter.reversePayment(reverse),
      other.reversePayment({ ...reverse, operationId: key() }),
    ]);
    expect(
      reversals.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const reversed = await adapter.payment(scope(), paid.id);
    expect(await adapter.payment(scope(), reversed.reversalId!)).toMatchObject({
      payment: { amount: '-120.00' },
      allocations: [
        {
          amount: '-120.00',
          reversedAllocationId: reversed.allocations[0]!.id,
        },
      ],
    });
    expect(
      (await adapter.invoice(scope(), invoice.id)).invoice.activeAllocationId,
    ).toBeUndefined();
    expect(
      await (await adapter.original(scope(), a.documentId!)).blob.text(),
    ).toBe(await pdf().text());
    await expect(
      adapter.reserveReceipt({ ...command(), paymentId: paid.id }),
    ).rejects.toMatchObject({ code: 'invalid_state' });
  });

  it('preserves exact three-place currency through payment and independent indexed live allocation', async () => {
    const invoice = await issued({
      currencyCode: 'KWD',
      lines: [{ description: 'Review', quantity: '1', unitRate: '1.234' }],
      terms: { kind: 'explicit', dueDate: '2026-05-10' },
    });
    const request = payment(invoice.id, {
      currencyCode: 'KWD',
      frozenScale: 3,
      amount: '1.2340',
      allocation: {
        kind: 'allocated',
        targets: [
          {
            kind: 'invoice',
            invoiceId: invoice.id,
            amount: '1.234',
            expectedRevision: 2,
          },
        ],
      },
    });
    await expect(
      adapter.confirmPayment({ ...request, frozenScale: 2 }),
    ).rejects.toMatchObject({ code: 'validation' });
    const confirmed = await adapter.confirmPayment(request);
    const entry = await adapter.payment(scope(), confirmed.id);
    expect(entry.payment).toMatchObject({
      currency: { code: 'KWD', scale: 3 },
      amount: '1.234',
    });
    const allocation = (await db
      .rows('payment_allocations')
      .get(entry.allocations[0]!.id))!;
    await expect(
      db
        .rows('payment_allocations')
        .add({ ...allocation, id: key(), paymentId: key() }),
    ).rejects.toMatchObject({ name: 'ConstraintError' });
    const zero = await issued({
      discount: { kind: 'percentage', amount: '100' },
    });
    await expect(
      adapter.confirmPayment(payment(zero.id, { amount: '0' })),
    ).rejects.toMatchObject({ code: 'validation' });
    expect(
      (await adapter.invoice(scope(), zero.id)).invoice.activeAllocationId,
    ).toBeUndefined();
  });

  it('requires explicit duplicate review with the actual candidate identities', async () => {
    const first = await adapter.confirmPayment(
      payment(undefined, { reference: '  Reference\u00a0ONE  ' }),
    );
    const request = payment(undefined, {
      reference: 'reference one',
      amount: '10',
      receivedDate: '2026-05-02',
    });
    await expect(adapter.confirmPayment(request)).rejects.toMatchObject({
      code: 'duplicate_payment',
      candidateIds: [first.id],
    });
    expect(
      (
        await adapter.duplicateCandidates(scope(), {
          customerId,
          amount: '10',
          currencyCode: 'ZAR',
          receivedDate: '2026-05-02',
          reference: 'Ｒｅｆｅｒｅｎｃｅ ONE',
        })
      ).map((row) => row.id),
    ).toEqual([first.id]);
    const second = await other.confirmPayment({
      ...request,
      operationId: key(),
      reviewedCandidateIds: [first.id],
    });
    await expect(
      adapter.confirmPayment({ ...request, reviewedCandidateIds: [first.id] }),
    ).rejects.toMatchObject({
      code: 'duplicate_payment',
      candidateIds: [first.id, second.id],
    });
    const accepted = {
      ...request,
      reviewedCandidateIds: [second.id, first.id],
    };
    const confirmed = await adapter.confirmPayment(accepted);
    expect(await other.confirmPayment(accepted)).toEqual(confirmed);
    expect(await adapter.audit(scope(), accepted.operationId)).toHaveLength(1);
    const pending = await adapter.reserveReceipt({
      ...command(),
      paymentId: confirmed.id,
    });
    await adapter.reversePayment({
      ...command(),
      paymentId: confirmed.id,
      today: '2026-05-05',
      effectiveDate: '2026-05-02',
      reason: 'Corrected',
    });
    expect((await adapter.receipt(scope(), pending.id)).state).toBe('void');
    await expect(finalise(pending)).rejects.toMatchObject({
      code: 'stale_revision',
    });
  });

  it('freezes receipt-facing profiles and registers an existing-receipt recovery key', async () => {
    const logo = await adapter.replaceLogo({
      ...command(),
      expectedRevision: 0,
      blob: raster(),
      sourceName: 'fixture.png',
    });
    const first = await adapter.confirmPayment(payment());
    const second = await adapter.confirmPayment(
      payment(undefined, { amount: '25' }),
    );
    await adapter.updateBusiness({
      ...command(),
      expectedRevision: 1,
      value: { name: 'Revised Studio', timezone: 'Africa/Johannesburg' },
    });
    await adapter.saveCustomer({
      ...command(),
      record: { id: customerId, expectedRevision: 0 },
      value: { name: 'Revised Client' },
    });
    const reservation = await adapter.reserveReceipt({
      ...command(),
      paymentId: first.id,
    });
    const retry = { ...command(), paymentId: first.id };
    const before = (await adapter.context())!.settings.ledgerRevision;
    expect(await other.reserveReceipt(retry)).toEqual(reservation);
    expect(await adapter.audit(scope(), retry.operationId)).toEqual([]);
    expect((await adapter.context())!.settings.ledgerRevision).toBe(before);
    await expect(
      adapter.reserveReceipt({ ...retry, paymentId: second.id }),
    ).rejects.toMatchObject({ code: 'idempotency_mismatch' });
    const receipt = await adapter.receipt(scope(), reservation.id);
    expect(receipt.payload).toMatchObject({
      issuer: { name: 'Example Studio', logoId: logo.id },
      customer: { name: 'Fictional Client' },
    });
    expect(receipt.payload.identifier).toBe('rct_2026_001_fictional_client');
    expect((await adapter.sequence(scope(), 'receipt', 2026))?.next).toBe(2);
  });

  it('gates the final stage on the frozen deposit and blocks reversal while final is live', async () => {
    const project = await adapter.createProject({
      ...command(),
      value: {
        customerId,
        description: 'Fictional commission',
        currencyCode: 'ZAR',
        agreedTotal: '400.01',
        depositPercent: '30',
      },
    });
    const depOrigin = { kind: 'deposit' as const, projectId: project.id };
    const finalOrigin = { kind: 'final' as const, projectId: project.id };
    const depositId = await draft({ origin: depOrigin, lines: [] });
    const competitor = await draft({ origin: depOrigin, lines: [] });
    const finalId = await draft({ origin: finalOrigin, lines: [] });
    await expect(reserve(finalId)).rejects.toMatchObject({
      code: 'invalid_state',
      detail: 'deposit_required',
    });
    const [left, right] = await Promise.all([
      adapter.reviewInvoice(scope(), depositId),
      other.reviewInvoice(scope(), competitor),
    ]);
    const reservations = await Promise.allSettled([
      adapter.reserveInvoice({ ...command(), ...left }),
      other.reserveInvoice({ ...command(), ...right }),
    ]);
    const one = reservations.find((value) => value.status === 'fulfilled');
    expect(
      reservations.filter((value) => value.status === 'fulfilled'),
    ).toHaveLength(1);
    if (!one) throw new Error('Missing deposit');
    await finalise(one.value);
    const paid = await adapter.confirmPayment(payment(one.value.id));
    const pendingFinal = await reserve(finalId);
    expect(
      (await adapter.invoice(scope(), finalId)).invoice.payload,
    ).toMatchObject({
      total: '280.01',
      stage: {
        deposit: '120.00',
        final: '280.01',
        depositInvoiceId: one.value.id,
      },
    });
    const reverse = {
      ...command(),
      paymentId: paid.id,
      today: '2026-05-05',
      effectiveDate: '2026-05-05',
      reason: 'Corrected',
    };
    await expect(adapter.reversePayment(reverse)).rejects.toMatchObject({
      code: 'invalid_state',
      detail: 'stage_conflict',
    });
    await adapter.voidInvoice({
      ...command(),
      id: finalId,
      expectedRevision: 1,
      reason: 'Abandoned',
    });
    await adapter.reversePayment(reverse);
    expect(await adapter.project(scope(), project.id)).toMatchObject({
      state: 'active',
      depositInvoiceId: one.value.id,
    });
    expect(
      await adapter.projectHistory(scope(), project.id, { limit: 2 }),
    ).toHaveLength(2);
    expect(
      (await adapter.document(scope(), pendingFinal.documentId!)).state,
    ).toBe('void');
    const raw = (await db.rows('projects').get(project.id))!;
    await db.rows('projects').put({
      ...raw,
      terms: { ...raw.terms, deposit: '119.00', final: '281.01' },
    });
    await expect(adapter.project(scope(), project.id)).rejects.toMatchObject({
      code: 'corrupt_record',
    });
  });

  it('settles nonconsecutive recurring periods, freezes prior applied settlement and releases invoice independently', async () => {
    const id = await plan();
    const paid = await adapter.confirmPayment(
      payment(undefined, {
        allocation: {
          kind: 'allocated',
          targets: [0, 2].map((index) => ({
            kind: 'period' as const,
            planId: id,
            index,
            expectedPlanRevision: 0,
            amount: '60',
          })),
        },
      }),
    );
    const first = await adapter.periods(scope(), id, { limit: 1 });
    expect(first[0]).toMatchObject({ start: '2026-04-01', amount: '60.00' });
    expect(
      (await adapter.periods(scope(), id, { after: first[0]!.start }))[0],
    ).toMatchObject({ start: '2026-06-01' });
    const reconcile = {
      ...command(),
      id,
      expectedRevision: 0,
      through: '2026-05-05',
    };
    const results = await Promise.allSettled([
      adapter.reconcile(reconcile),
      other.reconcile({ ...reconcile, operationId: key() }),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect((await adapter.plan(scope(), id)).nextIndex).toBe(2);
    const before = (await adapter.context())!.settings.ledgerRevision;
    await adapter.reconcile({
      ...reconcile,
      operationId: key(),
      expectedRevision: 1,
    });
    expect((await adapter.context())!.settings.ledgerRevision).toBe(before);
    const recurring = {
      origin: { kind: 'recurring' as const, planId: id, periodIndex: 0 },
      lines: [],
    };
    const invoiceId = await draft(recurring);
    const competing = await draft(recurring);
    const [left, right] = await Promise.all([
      adapter.reviewInvoice(scope(), invoiceId),
      other.reviewInvoice(scope(), competing),
    ]);
    const outcomes = await Promise.allSettled([
      adapter.reserveInvoice({ ...command(), ...left }),
      other.reserveInvoice({ ...command(), ...right }),
    ]);
    const pending = outcomes.find((result) => result.status === 'fulfilled');
    expect(
      outcomes.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    if (!pending) throw new Error('Missing recurring reservation');
    expect(
      (await adapter.invoice(scope(), pending.value.id)).invoice.payload,
    ).toMatchObject({
      total: '60.00',
      applied: '60.00',
      stillDue: '0.00',
      dueDate: '2026-04-08',
    });
    const reverse = {
      ...command(),
      paymentId: paid.id,
      today: '2026-05-05',
      effectiveDate: '2026-05-05',
      reason: 'Correction',
    };
    await expect(adapter.reversePayment(reverse)).rejects.toMatchObject({
      code: 'invalid_state',
      detail: 'pending_invoice',
    });
    await finalise(pending.value);
    await adapter.cancelInvoice({
      ...command(),
      id: pending.value.id,
      expectedRevision: 2,
      effectiveDate: '2026-05-05',
      reason: 'Optional invoice abandoned',
    });
    await expect(
      adapter.cancelPeriod({
        ...command(),
        id: first[0]!.id,
        expectedRevision: 3,
        effectiveDate: '2026-05-05',
        reason: 'Correction',
      }),
    ).rejects.toMatchObject({
      code: 'invalid_state',
      detail: 'settlement_conflict',
    });
    await adapter.reversePayment(reverse);
    const periods = await adapter.periods(scope(), id);
    expect(periods.map((period) => period.activeAllocationId)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    await adapter.cancelPeriod({
      ...command(),
      id: periods[0]!.id,
      expectedRevision: periods[0]!.revision,
      effectiveDate: '2026-05-05',
      reason: 'Correction',
    });
    expect((await adapter.periods(scope(), id))[0]?.state).toBe('cancelled');
  });

  it('preserves issued invoice and receipt snapshots after customer, service and default edits and archives', async () => {
    const rate = {
      name: 'Example service',
      description: 'Fictional line',
      unitRate: '2.400001',
      currencyCode: 'ZAR',
    };
    const service = await adapter.saveService({ ...command(), value: rate });
    const invoice = await issued({
      lines: [
        {
          serviceId: service.id,
          description: rate.description,
          unitRate: rate.unitRate,
          quantity: '50',
        },
      ],
    });
    const paymentResult = await adapter.confirmPayment(payment(invoice.id));
    const receipt = await adapter.reserveReceipt({
      ...command(),
      paymentId: paymentResult.id,
    });
    await finalise(receipt);
    const beforeInvoice = (await adapter.invoice(scope(), invoice.id)).invoice
      .payload;
    const beforeReceipt = (await adapter.receipt(scope(), receipt.id)).payload;
    const beforePayment = (await adapter.payment(scope(), paymentResult.id))
      .payment.receiptInputs;
    expect(beforeInvoice).toMatchObject({
      currency: { code: 'ZAR' },
      total: '120.00',
    });
    const record = { id: customerId, expectedRevision: 0 };
    await adapter.saveCustomer({
      ...command(),
      record,
      value: { name: 'Renamed Example' },
    });
    await expect(
      adapter.saveCustomer({
        ...command(),
        record,
        value: { name: 'Stale Example' },
      }),
    ).rejects.toMatchObject({ code: 'stale_revision' });
    await adapter.saveService({
      ...command(),
      record: { id: service.id, expectedRevision: 0 },
      value: { ...rate, unitRate: '0', currencyCode: 'JPY' },
    });
    await expect(
      adapter.archiveService({
        ...command(),
        id: service.id,
        expectedRevision: 0,
      }),
    ).rejects.toMatchObject({ code: 'stale_revision' });
    await adapter.archiveService({
      ...command(),
      id: service.id,
      expectedRevision: 1,
    });
    await adapter.archiveCustomer({
      ...command(),
      id: customerId,
      expectedRevision: 1,
    });
    await adapter.updateSettings({
      ...command(),
      expectedRevision: 0,
      value: {
        currencyCode: 'JPY',
        termDays: 15,
        locale: 'ja-JP',
        appearance: 'system',
      },
    });
    expect(
      (await adapter.invoice(scope(), invoice.id)).invoice.payload,
    ).toEqual(beforeInvoice);
    expect((await adapter.receipt(scope(), receipt.id)).payload).toEqual(
      beforeReceipt,
    );
    expect(
      (await adapter.payment(scope(), paymentResult.id)).payment.receiptInputs,
    ).toEqual(beforePayment);
    expect((await adapter.invoice(scope(), invoice.id)).lines[0]).toMatchObject(
      { serviceId: service.id, unitRate: rate.unitRate },
    );
  });

  it('keeps an early obligation collectible after plan cancellation and rejects new starts', async () => {
    const id = await plan({ start: '2026-06-01' });
    const origin = { kind: 'recurring' as const, planId: id, periodIndex: 0 };
    const invoice = await reserve(await draft({ origin, lines: [] }));
    const [period] = await adapter.periods(scope(), id);
    await adapter.changePlanState({
      ...command(),
      id,
      expectedRevision: 0,
      today: '2026-05-05',
      state: 'cancelled',
      reason: 'Arrangement ended',
    });
    await finalise(invoice);
    await adapter.archiveCustomer({
      ...command(),
      id: customerId,
      expectedRevision: 0,
    });
    const base = payment(undefined, {
      amount: '60',
      allocation: {
        kind: 'allocated',
        targets: [
          {
            kind: 'period',
            planId: id,
            index: 0,
            expectedPlanRevision: 1,
            amount: '60',
            period: { id: period!.id, expectedRevision: period!.revision },
          },
        ],
      },
    });
    const result = await adapter.confirmPayment(base);
    expect(
      (await adapter.payment(scope(), result.id)).payment.receiptInputs
        ?.allocations,
    ).toMatchObject([
      { period: { id: period!.id, start: '2026-06-01', amount: '60.00' } },
    ]);
    await expect(
      adapter.confirmPayment({
        ...base,
        operationId: key(),
        allocation: {
          kind: 'allocated',
          targets: [
            {
              kind: 'period',
              planId: id,
              index: 1,
              expectedPlanRevision: 1,
              amount: '60',
            },
          ],
        },
      }),
    ).rejects.toMatchObject({ code: 'invalid_state' });
    expect(await adapter.periods(scope(), id)).toHaveLength(1);
  });

  it('advances a bounded cursor through paused gaps, rolls back reconciliation and guards price versus early materialisation', async () => {
    const id = await plan({ start: '2024-06-01', cadence: 'weekly' });
    const first = {
      ...command(),
      id,
      expectedRevision: 0,
      through: '2026-05-05',
    };
    await rollbackAt(
      'recurring_plans',
      () => adapter.reconcile(first),
      'updating',
    );
    expect((await adapter.plan(scope(), id)).nextIndex).toBe(0);
    const page = await adapter.reconcile(first);
    expect(page).toMatchObject({ more: true });
    expect(page.relatedIds).toHaveLength(100);
    await expect(
      adapter.changePlanState({
        ...command(),
        id,
        expectedRevision: 1,
        today: '2026-05-05',
        state: 'paused',
      }),
    ).rejects.toMatchObject({ code: 'invalid_state' });
    const last = await adapter.reconcile({
      ...command(),
      id,
      expectedRevision: 1,
      through: '2026-05-05',
    });
    expect(last.more).toBe(false);
    await adapter.changePlanState({
      ...command(),
      id,
      expectedRevision: 2,
      today: '2026-05-05',
      state: 'paused',
    });
    const nextIndex = (await adapter.plan(scope(), id)).nextIndex;
    now = new Date('2026-06-04T12:00:00.000Z');
    const paused = await adapter.reconcile({
      ...command(),
      id,
      expectedRevision: 3,
      through: '2026-06-04',
    });
    expect(paused.relatedIds).toEqual([]);
    expect((await adapter.plan(scope(), id)).nextIndex).toBeGreaterThan(
      nextIndex,
    );
    await adapter.changePlanState({
      ...command(),
      id,
      expectedRevision: 4,
      today: '2026-06-04',
      state: 'active',
    });
    const monthly = await plan({ start: '2026-07-01' });
    const price = {
      ...command(),
      id: monthly,
      expectedRevision: 0,
      today: '2026-06-04',
      effectiveFrom: '2026-08-01',
      amount: '75',
    };
    const transfer = payment(undefined, {
      amount: '60',
      receivedDate: '2026-06-04',
      allocation: {
        kind: 'allocated',
        targets: [
          {
            kind: 'period',
            planId: monthly,
            index: 1,
            expectedPlanRevision: 0,
            amount: '60',
          },
        ],
      },
    });
    const race = await Promise.allSettled([
      adapter.changePlanPrice(price),
      other.confirmPayment(transfer),
    ]);
    expect(
      race.filter((outcome) => outcome.status === 'fulfilled'),
    ).toHaveLength(1);
    const result = await adapter.periods(scope(), monthly);
    if (result.length) {
      expect(result[0]?.amount).toBe('60.00');
      await expect(adapter.changePlanPrice(price)).rejects.toMatchObject({
        code: 'invalid_state',
        detail: 'frozen_period',
      });
    } else {
      await adapter.confirmPayment({
        ...transfer,
        operationId: key(),
        amount: '75',
        allocation: {
          kind: 'allocated',
          targets: [
            {
              kind: 'period',
              planId: monthly,
              index: 1,
              expectedPlanRevision: 1,
              amount: '75',
            },
          ],
        },
      });
      expect((await adapter.periods(scope(), monthly))[0]?.amount).toBe(
        '75.00',
      );
    }
  });

  it('checks compound uniqueness, rejects malformed stored rows and business scope mismatches', async () => {
    const picked = await draft();
    const invoice = (await db.rows('invoices').get(picked))!;
    const item = (await db.rows('invoice_items').toCollection().first())!;
    await expect(
      db.rows('invoice_items').add({ ...item, id: key() }),
    ).rejects.toMatchObject({ name: 'ConstraintError' });
    await db.rows('invoice_items').put({ ...item, businessId: key() });
    await expect(adapter.invoice(scope(), picked)).rejects.toMatchObject({
      code: 'scope_mismatch',
    });
    await db.rows('invoice_items').put(item);
    await db.rows('invoices').put({ ...invoice, total: '100' });
    await expect(reserve(picked)).rejects.toMatchObject({
      code: 'corrupt_record',
    });
    await expect(adapter.customer(scope(), 'bad UUID')).rejects.toMatchObject({
      code: 'validation',
    });
    await expect(adapter.customer(scope(), key())).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(
      adapter.customer({ businessId: key() }, customerId),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  it('rejects unsafe or corrupt artifacts and enforces independent document uniqueness keys', async () => {
    const reservation = await issued();
    const original = (await db.rows('documents').get(reservation.documentId!))!;
    const ownerId = key();
    const independentOwner = {
      ...original,
      id: key(),
      ownerId,
      ownerKey: `invoice:${ownerId}`,
    };
    await expect(
      db.rows('documents').add({ ...independentOwner, sequence: 8 }),
    ).rejects.toMatchObject({ name: 'ConstraintError' });
    await expect(
      db.rows('documents').add({
        ...independentOwner,
        identifier: 'other',
        foldedIdentifier: 'other',
      }),
    ).rejects.toMatchObject({ name: 'ConstraintError' });
    await expect(
      db.rows('documents').add({
        ...original,
        id: key(),
        sequence: 8,
        identifier: 'other',
        foldedIdentifier: 'other',
      }),
    ).rejects.toMatchObject({ name: 'ConstraintError' });
    await db.rows('documents').put({ ...original, filename: '../unsafe.pdf' });
    await expect(adapter.document(scope(), original.id)).rejects.toMatchObject({
      code: 'corrupt_record',
    });
    await db.rows('documents').put(original);
    const binary = (await db.rows('document_blobs').get(original.id))!;
    const bytes = new Uint8Array(await binary.blob.arrayBuffer());
    bytes[bytes.length - 1] = 0;
    await db
      .rows('document_blobs')
      .put({ ...binary, blob: new Blob([bytes], { type: 'application/pdf' }) });
    expect((await adapter.document(scope(), original.id)).identifier).toBe(
      original.identifier,
    );
    await expect(adapter.original(scope(), original.id)).rejects.toMatchObject({
      code: 'corrupt_record',
      detail: 'original digest',
    });
  });

  it.each([
    [
      'foreign business',
      (row) => ({ ...row, businessId: uid(8001) }),
      'scope_mismatch',
      'billing_periods',
    ],
    [
      'customer',
      (row) => ({ ...row, customerId: uid(8002) }),
      'corrupt_record',
      'plan period relationship',
    ],
    [
      'currency',
      (row) => ({ ...row, currency: { code: 'USD', scale: 2 } }),
      'corrupt_record',
      'currency_mismatch',
    ],
    [
      'due date',
      (row) => ({ ...row, dueDate: '2026-04-09' }),
      'corrupt_record',
      'frozen period definition',
    ],
    [
      'amount',
      (row) => ({ ...row, amount: '61.00' }),
      'corrupt_record',
      'frozen period definition',
    ],
    [
      'invoice pointer',
      (row) => ({ ...row, invoiceId: uid(8003) }),
      'corrupt_record',
      'live period invoice pointer',
    ],
  ] satisfies ReadonlyArray<
    readonly [
      string,
      (row: Row<'billing_periods'>) => Row<'billing_periods'>,
      string,
      string,
    ]
  >)(
    'rejects a recurring reservation with a corrupted period %s after review',
    async (_name, damage, code, detail) => {
      const id = await plan();
      await adapter.reconcile({
        ...command(),
        id,
        through: '2026-05-05',
        expectedRevision: 0,
      });
      const invoiceId = await draft({
        origin: { kind: 'recurring', planId: id, periodIndex: 0 },
        lines: [],
      });
      const request = {
        ...command(),
        ...(await adapter.reviewInvoice(scope(), invoiceId)),
      };
      const period = (await db
        .rows('billing_periods')
        .where('[planId+index]')
        .equals([id, 0])
        .first())!;
      await db.rows('billing_periods').put(damage(period));
      const before = await counts();
      await expect(other.reserveInvoice(request)).rejects.toMatchObject({
        code,
        detail,
      });
      expect(await counts()).toEqual(before);
      expect(await adapter.sequence(scope(), 'invoice', 2026)).toBeUndefined();
      expect(await adapter.audit(scope(), request.operationId)).toEqual([]);
    },
  );

  it('checks the project pointer and customer before reserving a reviewed stage', async () => {
    const project = await adapter.createProject({
      ...command(),
      value: {
        customerId,
        description: 'Stage links',
        currencyCode: 'ZAR',
        agreedTotal: '400',
        depositPercent: '30',
      },
    });
    const id = await draft({
      origin: { kind: 'deposit', projectId: project.id },
      lines: [],
    });
    const request = {
      ...command(),
      ...(await adapter.reviewInvoice(scope(), id)),
    };
    const row = (await db.rows('projects').get(project.id))!;
    await db.rows('projects').put({ ...row, customerId: key() });
    await expect(other.reserveInvoice(request)).rejects.toMatchObject({
      code: 'scope_mismatch',
      detail: 'stage customer',
    });
    await db.rows('projects').put({
      ...row,
      state: 'active',
      firstReservedAt: now.toISOString(),
      depositInvoiceId: key(),
    });
    await expect(other.reserveInvoice(request)).rejects.toMatchObject({
      code: 'corrupt_record',
      detail: 'stage live invoice pointer',
    });
    await db.rows('projects').put(row);
    expect(await adapter.pending(scope())).toEqual([]);
    expect(await adapter.sequence(scope(), 'invoice', 2026)).toBeUndefined();
    await adapter.reserveInvoice(request);
    expect((await adapter.project(scope(), project.id)).depositInvoiceId).toBe(
      id,
    );
  });

  it('keeps a reconciled grid consistent when the clock moves backwards or a frozen period is missing', async () => {
    const planId = await plan();
    await adapter.reconcile({
      ...command(),
      id: planId,
      through: '2026-05-05',
      expectedRevision: 0,
    });
    const id = await draft({
      origin: { kind: 'recurring', planId, periodIndex: 1 },
      lines: [],
    });
    const request = {
      ...command(),
      ...(await adapter.reviewInvoice(scope(), id)),
    };
    const period = (await db
      .rows('billing_periods')
      .where('[planId+index]')
      .equals([planId, 1])
      .first())!;
    await db.rows('billing_periods').delete(period.id);
    await expect(other.reserveInvoice(request)).rejects.toMatchObject({
      code: 'corrupt_record',
      detail: 'missing reconciled period',
    });
    await db.rows('billing_periods').add(period);
    now = new Date('2026-04-30T10:00:00.000Z');
    await expect(
      other.changePlanState({
        ...command(),
        id: planId,
        expectedRevision: 1,
        today: '2026-04-30',
        state: 'paused',
      }),
    ).rejects.toMatchObject({
      code: 'invalid_state',
      detail: 'business date precedes reconciliation cursor',
    });
    expect(await adapter.plan(scope(), planId)).toMatchObject({
      nextIndex: 2,
      state: 'active',
      revision: 1,
    });
    expect(await adapter.sequence(scope(), 'invoice', 2026)).toBeUndefined();
  });

  it('validates document ownership, stored line positions and the active allocation index before settlement', async () => {
    const invoice = await issued();
    const doc = (await db.rows('documents').get(invoice.documentId!))!;
    const item = (await db
      .rows('invoice_items')
      .where('[invoiceId+position]')
      .equals([invoice.id, 0])
      .first())!;
    const row = (await db.rows('invoices').get(invoice.id))!;
    const request = payment(invoice.id);
    await db.rows('documents').put({ ...doc, businessId: key() });
    await expect(other.confirmPayment(request)).rejects.toMatchObject({
      code: 'scope_mismatch',
      detail: 'documents',
    });
    await db.rows('documents').put(doc);
    await db.rows('invoice_items').put({ ...item, position: 1 });
    await expect(other.confirmPayment(request)).rejects.toMatchObject({
      code: 'corrupt_record',
      detail: 'invoice lines',
    });
    await db.rows('invoice_items').put(item);
    await db.rows('invoices').put({ ...row, activeAllocationId: key() });
    await expect(other.confirmPayment(request)).rejects.toMatchObject({
      code: 'corrupt_record',
      detail: 'live allocation pointer',
    });
    await db.rows('invoices').put(row);
    expect(await adapter.audit(scope(), request.operationId)).toEqual([]);
    const confirmed = await adapter.confirmPayment(request);
    expect(
      (await adapter.payment(scope(), confirmed.id)).allocations,
    ).toHaveLength(1);
  });

  it('validates the frozen invoice allocation and receipt customer before committing compensation', async () => {
    const invoice = await issued();
    const paymentResult = await adapter.confirmPayment(payment(invoice.id));
    const receipt = await adapter.reserveReceipt({
      ...command(),
      paymentId: paymentResult.id,
    });
    const paymentRow = (await db.rows('payments').get(paymentResult.id))!;
    const receiptRow = (await db.rows('receipts').get(receipt.id))!;
    const inputs = paymentRow.receiptInputs!;
    const [allocation] = inputs.allocations;
    const request = {
      ...command(),
      paymentId: paymentResult.id,
      today: '2026-05-05',
      effectiveDate: '2026-05-05',
      reason: 'Bank correction',
    };
    await db.rows('payments').put({
      ...paymentRow,
      receiptInputs: {
        ...inputs,
        allocations: [{ ...allocation!, amount: '121.00' }],
      },
    });
    await expect(other.reversePayment(request)).rejects.toMatchObject({
      code: 'corrupt_record',
      detail: 'receipt allocation set',
    });
    await db.rows('payments').put({
      ...paymentRow,
      amount: '121.00',
      receiptInputs: { ...inputs, amount: '121.00' },
    });
    await expect(other.reversePayment(request)).rejects.toMatchObject({
      code: 'corrupt_record',
      detail: 'receipt allocation total',
    });
    await db.rows('payments').put(paymentRow);
    await db.rows('payments').put({
      ...paymentRow,
      receiptInputs: {
        ...inputs,
        allocations: [{ ...allocation!, identifier: 'inv_2026_099_other' }],
      },
    });
    await expect(other.reversePayment(request)).rejects.toMatchObject({
      code: 'corrupt_record',
      detail: 'receipt invoice snapshot',
    });
    await db.rows('payments').put(paymentRow);
    await db.rows('receipts').put({ ...receiptRow, customerId: key() });
    await expect(other.reversePayment(request)).rejects.toMatchObject({
      code: 'corrupt_record',
      detail: 'receipt document relationship',
    });
    await db.rows('receipts').put(receiptRow);
    expect((await adapter.receipt(scope(), receipt.id)).state).toBe(
      'pending_pdf',
    );
    expect(await adapter.audit(scope(), request.operationId)).toEqual([]);
    const compensation = await adapter.reversePayment(request);
    const [offset] = (await adapter.payment(scope(), compensation.id))
      .allocations;
    const negative = (await db.rows('payment_allocations').get(offset!.id))!;
    await db
      .rows('payment_allocations')
      .put({ ...negative, amount: '-119.00' });
    await expect(
      adapter.payment(scope(), paymentResult.id),
    ).rejects.toMatchObject({
      code: 'corrupt_record',
      detail: 'compensation allocation',
    });
  });

  it('rolls back a reviewed reservation when the business logo original is missing', async () => {
    const logo = await adapter.replaceLogo({
      ...command(),
      expectedRevision: 0,
      blob: raster(),
      sourceName: 'fixture.png',
    });
    const id = await draft();
    const request = {
      ...command(),
      ...(await adapter.reviewInvoice(scope(), id)),
    };
    const original = (await db.rows('document_blobs').get(logo.id))!;
    await db.rows('document_blobs').delete(logo.id);
    const before = await counts();
    const context = await adapter.context();
    const rows = await db.rows('invoice_items').toArray();
    await expect(other.reserveInvoice(request)).rejects.toMatchObject({
      code: 'corrupt_record',
      detail: 'missing logo original',
    });
    expect(await counts()).toEqual(before);
    expect(await adapter.context()).toEqual(context);
    expect(await db.rows('invoice_items').toArray()).toEqual(rows);
    expect(await adapter.sequence(scope(), 'invoice', 2026)).toBeUndefined();
    await db.rows('document_blobs').add(original);
    await adapter.reserveInvoice(request);
    expect(
      (await adapter.invoice(scope(), id)).invoice.payload?.issuer.logoId,
    ).toBe(logo.id);
  });

  it('keeps a temporarily denied database closed and recovers the same reviewed draft after reopen', async () => {
    const id = await draft();
    const request = {
      ...command(),
      ...(await adapter.reviewInvoice(scope(), id)),
    };
    other.close();
    const open = vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
      throw new DOMException('fixture access denied', 'SecurityError');
    });
    try {
      await expect(other.open()).rejects.toMatchObject({
        code: 'storage_unavailable',
        retryable: true,
        detail: 'SecurityError',
      });
      await expect(other.reserveInvoice(request)).rejects.toMatchObject({
        code: 'storage_unavailable',
        retryable: true,
      });
    } finally {
      open.mockRestore();
    }
    await other.open();
    expect(await other.reviewInvoice(scope(), id)).toMatchObject({
      id,
      review: request.review,
    });
    expect(await other.sequence(scope(), 'invoice', 2026)).toBeUndefined();
    await other.reserveInvoice(request);
    expect((await adapter.invoice(scope(), id)).invoice.state).toBe(
      'pending_pdf',
    );
  });

  it('closes stale connections and rolls back failed and blocked upgrades', async () => {
    const tables = { test_fixture: 'id' };
    const fixture = { id: 'test-only' };
    const options = { name, indexedDB, IDBKeyRange };
    const failing = new LedgerDatabase(options, [
      {
        version: 2,
        stores: tables,
        upgrade: async (transaction) => {
          await transaction.table('test_fixture').add(fixture);
          throw new Error('fixture upgrade failure');
        },
      },
    ]);
    await expect(failing.connect()).rejects.toMatchObject({ code: 'upgrade' });
    await expect(adapter.context()).rejects.toMatchObject({
      code: 'reload_required',
    });
    const current = connectLedger(new Operations(options));
    await current.open();
    expect((await current.context())?.business.id).toBe(identity.business.id);
    current.close();
    failing.close();

    const hold = new Dexie(name, { indexedDB, IDBKeyRange, autoOpen: false });
    hold.version(1).stores(stores);
    hold.on('versionchange', () => false);
    await hold.open();
    const blocked = new LedgerDatabase(options, [
      {
        version: 2,
        stores: tables,
        upgrade: async (transaction) => {
          await transaction.table('test_fixture').add(fixture);
        },
      },
    ]);
    await expect(blocked.connect()).rejects.toMatchObject({ code: 'blocked' });
    hold.close();
    blocked.close();
    await current.open();
    expect((await current.context())?.business.id).toBe(identity.business.id);
    current.close();
    const upgraded = new LedgerDatabase(options, [
      {
        version: 2,
        stores: tables,
        upgrade: async (transaction) => {
          await transaction.table('test_fixture').add(fixture);
        },
      },
    ]);
    try {
      await upgraded.connect();
      expect(await upgraded.table('test_fixture').get(fixture.id)).toEqual(
        fixture,
      );
      expect(
        (await upgraded.rows('businesses').get(identity.business.id))?.name,
      ).toBe('Example Studio');
      await expect(current.open()).rejects.toMatchObject({
        code: 'reload_required',
      });
    } finally {
      upgraded.close();
    }
  });

  it('rejects a mismatched physical schema without letting Dexie change it', async () => {
    const options = { name: `${name}-corrupt`, indexedDB, IDBKeyRange };
    const mismatched = new Dexie(options.name, options);
    mismatched.version(1).stores({ fixture: 'id' });
    await mismatched.open();
    await mismatched.table('fixture').add({ id: 'preserve' });
    mismatched.close();
    const protectedLedger = createLedger(options);
    try {
      await expect(protectedLedger.open()).rejects.toMatchObject({
        code: 'upgrade',
        detail: 'physical schema mismatch',
      });
      await mismatched.open();
      expect(mismatched.backendDB().version).toBe(10);
      expect([...mismatched.backendDB().objectStoreNames]).toEqual(['fixture']);
      expect(await mismatched.table('fixture').get('preserve')).toEqual({
        id: 'preserve',
      });
    } finally {
      protectedLedger.close();
      await mismatched.delete();
    }
  });
});

it('handles unavailable IndexedDB and unsupported storage capability calls in Node', async () => {
  const unavailable = createLedger();
  await expect(unavailable.open()).rejects.toMatchObject({
    code: 'storage_unavailable',
  });
  expect(await estimateStorage()).toEqual({ status: 'unsupported' });
  expect(await isStoragePersisted()).toEqual({ status: 'unsupported' });
  expect(await requestStoragePersistence()).toEqual({ status: 'unsupported' });
});

it('reports browser storage method capability without calling persistence automatically', async () => {
  const estimate = vi.fn().mockResolvedValue({ quota: 1024, usage: 512 });
  const persisted = vi.fn().mockResolvedValue(false);
  const persist = vi
    .fn()
    .mockRejectedValue(new DOMException('fixture denied', 'SecurityError'));
  vi.stubGlobal('navigator', { storage: { estimate, persisted, persist } });
  try {
    expect(await estimateStorage()).toEqual({
      status: 'available',
      value: { quota: 1024, usage: 512 },
    });
    expect(await isStoragePersisted()).toEqual({
      status: 'available',
      value: false,
    });
    expect(persist).not.toHaveBeenCalled();
    expect(await requestStoragePersistence()).toEqual({
      status: 'unavailable',
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
