import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { LedgerContext, LedgerPort } from '../../application/ledger';
import { Operations } from './core';
import { LedgerDatabase } from './database';
import { connectLedger, createLedger } from './index';

let options: {
  name: string;
  indexedDB: IDBFactory;
  IDBKeyRange: typeof IDBKeyRange;
  onReloadRequired?: () => void;
};
let active: LedgerPort[];
let current: LedgerPort;
let context: LedgerContext;

const command = (data = context) => ({
  businessId: data.business.id,
  generation: data.settings.generation,
  operationId: crypto.randomUUID(),
});
const setup = {
  profile: { name: 'Fictional Directory Studio', timezone: 'UTC' },
};

async function openV2() {
  const port = createLedger(options);
  active.push(port);
  await port.open();
  return port;
}

beforeEach(() => {
  options = {
    name: 'directory-fixture',
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  };
  active = [];
});

afterEach(() => {
  for (const port of active) port.close();
});

it('migrates existing v1 directories and retains audit and operation replay across the version change', async () => {
  let reloadRequired = false;
  const legacyOptions = {
    ...options,
    onReloadRequired: () => {
      reloadRequired = true;
    },
  };
  const legacy = connectLedger(
    new Operations(legacyOptions, new LedgerDatabase(legacyOptions)),
  );
  active.push(legacy);
  await legacy.open();
  context = await legacy.bootstrap(setup);
  const saved = {
    ...command(),
    value: { name: 'Ｆable Customer', phone: '+61 2 5550 0100' },
  };
  const customer = await legacy.saveCustomer(saved);
  const service = await legacy.saveService({
    ...command(),
    value: {
      name: 'Ｆable Writing',
      description: 'Fictional work',
      currencyCode: 'KWD',
      unitRate: '5.123456',
    },
  });
  await legacy.archiveService({
    ...command(),
    id: service.id,
    expectedRevision: 0,
  });

  current = await openV2();
  expect(reloadRequired).toBe(true);
  await expect(legacy.context()).rejects.toMatchObject({
    code: 'reload_required',
  });
  const scope = { businessId: context.business.id };
  expect(
    (await current.listCustomers(scope, { prefix: ' fAbLE ' })).items,
  ).toMatchObject([{ id: customer.id, phone: '+61 2 5550 0100' }]);
  expect((await current.listServices(scope)).items).toEqual([]);
  expect(
    (
      await current.listServices(scope, {
        prefix: 'fable',
        visibility: 'archived',
      })
    ).items,
  ).toMatchObject([
    { id: service.id, unitRate: '5.123456', currencyCode: 'KWD', revision: 1 },
  ]);
  expect(await current.saveCustomer(saved)).toEqual(customer);
  expect(await current.audit(scope, saved.operationId)).toHaveLength(1);
  expect((await current.context())?.settings.ledgerRevision).toBe(4);
});

it('paginates normalized prefix keys with tied names across page boundaries and scopes every query', async () => {
  current = await openV2();
  context = await current.bootstrap(setup);
  const scope = { businessId: context.business.id };
  const ids: string[] = [];
  for (const name of [
    'Beta Example',
    'Ａlpha One',
    'alpha one',
    'Alpha One',
    'Alpha Two',
    'XAlpha',
    '\uffffexample',
  ]) {
    const item = await current.saveCustomer({ ...command(), value: { name } });
    if (
      name.toLowerCase().includes('lpha') &&
      name !== 'XAlpha' &&
      name !== 'Alpha Two'
    )
      ids.push(item.id);
  }
  const prefix = { prefix: 'aLpHa', limit: 2 };
  const first = await current.listCustomers(scope, prefix);
  const second = await current.listCustomers(scope, {
    ...prefix,
    after: first.next,
  });
  expect([...first.items, ...second.items].map(({ id }) => id)).toEqual([
    ...ids.sort(),
    (await current.listCustomers(scope, { prefix: 'alpha two' })).items[0]!.id,
  ]);
  expect(second.next).toBeUndefined();
  expect(
    (await current.listCustomers(scope, { prefix: 'lpha' })).items,
  ).toEqual([]);
  expect(
    (await current.listCustomers(scope, { prefix: '\uffff' })).items,
  ).toHaveLength(1);
  const firstResult = first.items[0]!;
  await current.archiveCustomer({
    ...command(),
    id: firstResult.id,
    expectedRevision: firstResult.revision,
  });
  expect(
    (
      await current.listCustomers(scope, {
        prefix: 'alpha',
        visibility: 'archived',
      })
    ).items,
  ).toMatchObject([{ id: firstResult.id }]);
  expect(
    (await current.listCustomers(scope, { prefix: 'alpha' })).items,
  ).toHaveLength(3);
  await expect(
    current.listCustomers(scope, { limit: 101 }),
  ).rejects.toMatchObject({ code: 'validation' });
  await expect(
    current.listCustomers(scope, { ...prefix, prefix: 'b', after: first.next }),
  ).rejects.toMatchObject({ code: 'validation' });
  await expect(
    current.listCustomers({ businessId: crypto.randomUUID() }),
  ).rejects.toMatchObject({ code: 'not_found' });
});

it('replays the exact bootstrap request, preserves the concurrent business and updates appearance narrowly', async () => {
  const first = await openV2();
  const second = await openV2();
  expect(await first.context()).toBeUndefined();
  const setupRequest = {
    ...setup,
    operationId: crypto.randomUUID(),
    appearance: 'dark' as const,
  };
  const result = await first.bootstrap(setupRequest);
  const other = await second.bootstrap({
    ...setup,
    operationId: crypto.randomUUID(),
    profile: { ...setup.profile, name: 'Other Example' },
  });
  expect(result.created).toBe(true);
  expect(other.created).toBe(false);
  expect(other.business).toEqual(result.business);
  expect(other.settings).toMatchObject({
    appearance: 'dark',
    currencyCode: 'ZAR',
    locale: 'en-ZA',
    termDays: 2,
  });
  expect((await second.bootstrap(setupRequest)).created).toBe(true);
  await expect(
    second.bootstrap({ ...setupRequest, appearance: 'light' }),
  ).rejects.toMatchObject({ code: 'idempotency_mismatch' });
  const scope = { businessId: result.business.id };
  const appearance = {
    ...command(result),
    expectedRevision: 0,
    appearance: 'light' as const,
  };
  const committed = await first.updateAppearance(appearance);
  expect(await second.updateAppearance(appearance)).toEqual(committed);
  await expect(
    first.updateAppearance({ ...appearance, operationId: crypto.randomUUID() }),
  ).rejects.toMatchObject({ code: 'stale_revision' });
  const noOp = {
    ...appearance,
    operationId: crypto.randomUUID(),
    expectedRevision: 1,
  };
  await second.updateAppearance(noOp);
  expect(await first.audit(scope, noOp.operationId)).toHaveLength(0);
  expect((await first.context())?.settings).toMatchObject({
    appearance: 'light',
    revision: 1,
    ledgerRevision: 2,
    termDays: 2,
  });
});

it('rejects stale floor confirmation and leaves independent sequence state untouched', async () => {
  current = await openV2();
  context = await current.bootstrap(setup);
  const scope = { businessId: context.business.id };
  expect(await current.sequence(scope, 'invoice', 2026)).toBeUndefined();
  const floor = {
    ...command(),
    year: 2026,
    kind: 'invoice' as const,
    floor: 25,
    expectedRevision: -1,
  };
  const result = await current.setSequenceFloor(floor);
  expect(await current.setSequenceFloor(floor)).toEqual(result);
  await expect(
    current.setSequenceFloor({
      ...floor,
      operationId: crypto.randomUUID(),
      floor: 40,
    }),
  ).rejects.toMatchObject({ code: 'stale_revision' });
  await expect(
    current.setSequenceFloor({
      ...floor,
      operationId: crypto.randomUUID(),
      floor: 15,
      expectedRevision: 0,
    }),
  ).rejects.toMatchObject({ code: 'invalid_state' });
  expect(await current.sequence(scope, 'invoice', 2026)).toMatchObject({
    floor: 25,
    next: 25,
    revision: 0,
  });
  expect(await current.sequence(scope, 'receipt', 2026)).toBeUndefined();
  expect(await current.sequence(scope, 'invoice', 2027)).toBeUndefined();
});

it.each(['-1', '1e4', '1.1234567', '1000000000000000000'])(
  'rejects invalid editable service amount %s before committing',
  async (unitRate) => {
    current = await openV2();
    context = await current.bootstrap(setup);
    const scope = { businessId: context.business.id };
    await expect(
      current.saveService({
        ...command(),
        value: {
          name: 'Sample',
          description: 'Fictional',
          currencyCode: 'ZAR',
          unitRate,
        },
      }),
    ).rejects.toMatchObject({ code: 'validation' });
    expect((await current.listServices(scope)).items).toEqual([]);
    expect((await current.context())?.settings.ledgerRevision).toBe(1);
  },
);
