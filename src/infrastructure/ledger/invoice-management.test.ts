import Dexie from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoiceIssuance } from '../../application/invoice-issuance';
import type { InvoiceRenderer } from '../../application/invoice-issuance';
import { LedgerError } from '../../application/ledger';
import type {
  Command,
  DraftInput,
  InvoiceReview,
  LedgerContext,
  LedgerPort,
} from '../../application/ledger';
import { connectLedger, createLedger } from './index';
import { workspaceOperations } from './workspace';

const bytes = (word = 'fictional') =>
  new Blob([`%PDF-1.7\n${word}`], { type: 'application/pdf' });
const pdf = (word?: string) => ({
  payloadVersion: 1 as const,
  blob: bytes(word),
});

function raster(width = 1) {
  const data = new Uint8Array(33);
  const view = new DataView(data.buffer);
  [0x89504e47, 0x0d0a1a0a, 13, 0x49484452, width, 1].forEach((word, index) =>
    view.setUint32(index * 4, word),
  );
  return new Blob([data], { type: 'image/png' });
}

describe('invoice workspace on the existing V2 ledger', () => {
  let options: {
    name: string;
    indexedDB: IDBFactory;
    IDBKeyRange: typeof IDBKeyRange;
    clock: () => Date;
  };
  let ops: ReturnType<typeof workspaceOperations>;
  let ledger: LedgerPort;
  let other: LedgerPort;
  let context: LedgerContext;
  let customerId: string;
  const scope = () => ({ businessId: context.business.id });
  const command = (): Command => ({
    ...scope(),
    generation: context.settings.generation,
    operationId: crypto.randomUUID(),
  });
  const input = (override?: Partial<DraftInput>): DraftInput => ({
    customerId,
    currencyCode: 'ZAR',
    origin: { kind: 'standard' },
    issueDate: '2026-06-08',
    lines: [
      { description: 'Fictional work', quantity: '1', unitRate: '0.335' },
    ],
    discount: { kind: 'none' },
    ...override,
  });
  const save = async (override?: Partial<DraftInput>) =>
    (await ledger.saveDraft({ ...command(), value: input(override) })).id;
  const detail = (id: string) => ledger.invoiceDetail(scope(), id);
  const review = (id: string) => ledger.reviewInvoice(scope(), id);
  const confirmed = (result: InvoiceReview) => ({
    ...command(),
    ...result,
    confirmed: true as const,
  });
  const sequence = () => ledger.sequence(scope(), 'invoice', 2026);
  const render = () => vi.fn<InvoiceRenderer['render']>(async () => pdf());

  beforeEach(async () => {
    options = {
      name: 'fictional-invoice-workspace',
      indexedDB: new IDBFactory(),
      IDBKeyRange,
      clock: () => new Date('2026-06-11T23:00:00Z'),
    };
    ops = workspaceOperations(options);
    ledger = connectLedger(ops);
    other = createLedger(options);
    await ledger.open();
    await other.open();
    context = await ledger.bootstrap({
      profile: {
        name: 'Fictional Studio',
        timezone: 'Africa/Johannesburg',
        banking: 'Example Bank',
      },
    });
    customerId = (
      await ledger.saveCustomer({
        ...command(),
        value: { name: 'Ｆictional Client', email: 'client@example.test' },
      })
    ).id;
  });
  afterEach(async () => {
    ledger.close();
    other.close();
    await new Dexie(options.name, options).delete();
  });

  it('reopens the complete draft, retains line identities after reordering, and validates referenced services', async () => {
    const service = await ledger.saveService({
      ...command(),
      value: {
        name: 'Illustration',
        description: 'A sample portrait',
        unitRate: '1.234567',
        currencyCode: 'ZAR',
      },
    });
    const id = await save({
      origin: { kind: 'ad_hoc' },
      discount: { kind: 'percentage', amount: '12.5' },
      terms: { kind: 'explicit', dueDate: '2026-06-20' },
      notes: 'Fictional notes',
      lines: [
        ...input().lines,
        {
          description: 'Edited portrait',
          quantity: '2.5',
          unitRate: '1.234567',
          serviceId: service.id,
        },
      ],
    });
    const initial = await detail(id);
    expect(initial).toMatchObject({
      revision: 0,
      generation: context.settings.generation,
      dueDate: '2026-06-20',
      total: '3.00',
    });
    expect(initial.draft!.input).toMatchObject({
      discount: { kind: 'percentage', amount: '12.5' },
      terms: { kind: 'explicit', dueDate: '2026-06-20' },
      notes: 'Fictional notes',
      origin: { kind: 'ad_hoc' },
      lines: [
        { unitRate: '0.335' },
        {
          description: 'Edited portrait',
          quantity: '2.5',
          unitRate: '1.234567',
          serviceId: service.id,
        },
      ],
    });
    const [a, b] = initial.draft!.input.lines;
    const update = {
      ...command(),
      record: { id, expectedRevision: 0 },
      value: { ...initial.draft!.input, lines: [b!, a!] },
    };
    await ledger.saveDraft(update);
    await expect(ledger.saveDraft(update)).resolves.toEqual({ id });
    expect((await detail(id)).draft!.input.lines.map(({ id }) => id)).toEqual([
      b!.id,
      a!.id,
    ]);
    await expect(
      other.saveDraft({ ...update, ...command() }),
    ).rejects.toMatchObject({ code: 'stale_revision' });
    await expect(
      ledger.saveDraft({
        ...update,
        ...command(),
        record: { id, expectedRevision: 1 },
        value: { ...update.value, lines: [a!, a!] },
      }),
    ).rejects.toMatchObject({ code: 'validation' });
    await other.archiveService({
      ...command(),
      id: service.id,
      expectedRevision: 0,
    });
    await expect(
      ledger.saveDraft({
        ...update,
        ...command(),
        record: { id, expectedRevision: 1 },
      }),
    ).rejects.toMatchObject({ detail: 'service availability or currency' });
    expect((await review(id)).review.lines[0]).toMatchObject({
      serviceId: service.id,
      unitRate: '1.234567',
    });
    expect(await ledger.invoiceToday(scope())).toBe('2026-06-12');
  });

  it('scans across indexed batches, sorts tied dates by UUID and searches frozen versus current names', async () => {
    const historical = await save();
    const old = await invoiceIssuance(ledger, { render: render() }).issue(
      confirmed(await review(historical)),
      command().operationId,
    );
    expect(old.state).toBe('issued');
    await ledger.saveCustomer({
      ...command(),
      record: { id: customerId, expectedRevision: 0 },
      value: { name: 'Renamed Fictional Client' },
    });
    const tied = await Promise.all(
      Array.from({ length: 66 }, () => save({ issueDate: '2026-06-09' })),
    );
    const zero = await save({
      issueDate: '2026-06-10',
      currencyCode: 'JPY',
      discount: { kind: 'percentage', amount: '100' },
    });
    const z = await invoiceIssuance(ledger, { render: render() }).issue(
      confirmed(await review(zero)),
      command().operationId,
    );
    expect(z).toMatchObject({
      state: 'issued',
      invoice: { settlement: 'zero', total: '0' },
    });
    const blobs = ops.db.rows('document_blobs').hook('reading');
    const deny = () => {
      throw new Error('List opened original bytes');
    };
    blobs.subscribe(deny);
    try {
      await expect(
        ledger.listInvoices(scope(), {
          prefix: 'fictional',
          state: 'overdue',
          limit: 1,
        }),
      ).resolves.toMatchObject({
        items: [{ id: historical, settlement: 'overdue', total: '0.34' }],
      });
      const list = await ledger.listInvoices(scope(), {
        state: 'draft',
        prefix: 'RENAMED',
        order: 'oldest',
        limit: 2,
        from: '2026-06-09',
        through: '2026-06-09',
      });
      const sorted = tied.sort();
      expect(list.items.map(({ id }) => id)).toEqual(sorted.slice(0, 2));
      const next = await ledger.listInvoices(scope(), {
        state: 'draft',
        prefix: 'renamed',
        order: 'oldest',
        limit: 2,
        after: list.next,
      });
      expect(next.items.map(({ id }) => id)).toEqual(sorted.slice(2, 4));
      expect(
        (
          await ledger.listInvoices(scope(), { state: 'draft', limit: 2 })
        ).items.map(({ id }) => id),
      ).toEqual(sorted.slice(-2).reverse());
      await expect(
        ledger.listInvoices(scope(), { state: 'zero', currencyCode: 'JPY' }),
      ).resolves.toMatchObject({ items: [{ id: zero }] });
      await expect(
        ledger.listInvoices(scope(), {
          prefix: 'INV_2026_001',
          currencyCode: 'ZAR',
        }),
      ).resolves.toMatchObject({ items: [{ id: historical }] });
    } finally {
      blobs.unsubscribe(deny);
    }
    await expect(
      ledger.listInvoices({ businessId: crypto.randomUUID() }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      ledger.listInvoices(scope(), {
        from: '2026-06-10',
        through: '2026-06-08',
      }),
    ).rejects.toMatchObject({ code: 'validation' });
  });

  it('applies service currency across the full directory search', async () => {
    await Promise.all(
      Array.from({ length: 29 }, (_, index) =>
        ledger.saveService({
          ...command(),
          value: {
            name: `Example A ${index}`,
            description: 'Fixture',
            currencyCode: 'JPY',
            unitRate: '1',
          },
        }),
      ),
    );
    const service = await ledger.saveService({
      ...command(),
      value: {
        name: 'Example Z',
        description: 'Fixture',
        currencyCode: 'ZAR',
        unitRate: '1',
      },
    });
    expect(
      (
        await ledger.listServices(scope(), {
          prefix: 'example',
          limit: 1,
          currencyCode: 'ZAR',
        })
      ).items,
    ).toMatchObject([{ id: service.id }]);
  });

  it.each([
    'customer',
    'profile',
    'banking',
    'logo',
    'notes',
    'footer',
    'locale',
    'termsLine',
  ] as const)(
    'rejects changed %s between review and reservation, even for fixed due dates',
    async (field) => {
      const id = await save({
        terms: { kind: 'explicit', dueDate: '2026-06-10' },
      });
      const old = await review(id);
      const { business, settings } = (await other.context())!;
      if (field === 'customer') {
        await other.saveCustomer({
          ...command(),
          record: { id: customerId, expectedRevision: 0 },
          value: { name: 'Ｆictional Client', email: 'changed@example.test' },
        });
      } else if (field === 'logo') {
        await other.replaceLogo({
          ...command(),
          expectedRevision: business.revision,
          blob: raster(),
          sourceName: 'fictional.png',
        });
      } else if (field === 'banking' || field === 'profile') {
        await other.updateBusiness({
          ...command(),
          expectedRevision: business.revision,
          value: {
            name: business.name,
            timezone: business.timezone,
            banking:
              field === 'banking' ? 'Different Example Bank' : business.banking,
            descriptor:
              field === 'profile' ? 'Fictional descriptor' : undefined,
          },
        });
      } else {
        await other.updateSettings({
          ...command(),
          expectedRevision: settings.revision,
          value: {
            currencyCode: settings.currencyCode,
            termDays: settings.termDays,
            appearance: settings.appearance,
            locale: field === 'locale' ? 'en-GB' : settings.locale,
            ...(field !== 'locale' ? { [field]: 'New fictional wording' } : {}),
          },
        });
      }
      await expect(
        ledger.reserveInvoice({ ...command(), ...old }),
      ).rejects.toMatchObject({ code: 'stale_review' });
      expect(await sequence()).toBeUndefined();
      await expect(
        ledger.reserveInvoice({ ...command(), ...(await review(id)) }),
      ).resolves.toMatchObject({ id });
    },
  );

  it('preserves a matching reservation retry after unrelated writes and freezes the original logo and payload', async () => {
    await ledger.replaceLogo({
      ...command(),
      expectedRevision: 0,
      blob: raster(),
      sourceName: 'example.png',
    });
    const id = await save({ notes: 'Original fictional note' });
    const reviewed = await review(id);
    await other.saveCustomer({
      ...command(),
      value: { name: 'Unrelated example customer' },
    });
    const { confirmed: _, ...request } = confirmed(reviewed);
    void _;
    const reserved = await ledger.reserveInvoice(request);
    await other.replaceLogo({
      ...command(),
      expectedRevision: 1,
      blob: raster(2),
      sourceName: 'new-example.png',
    });
    expect(await ledger.reserveInvoice(request)).toEqual(reserved);
    const renderer = render();
    const result = await invoiceIssuance(other, {
      render: renderer,
    }).retryPending(command(), id);
    expect(result).toMatchObject({
      state: 'issued',
      invoice: { identifier: 'inv_2026_001_fictional_client' },
    });
    const [payload, logo] = renderer.mock.calls[0]!;
    expect(payload.notes).toBe('Original fictional note');
    expect(payload.issuer.logoId).toBe(reviewed.review.content.issuer.logoId);
    expect(new Uint8Array(await logo!.arrayBuffer())).toEqual(
      new Uint8Array(await raster().arrayBuffer()),
    );
    expect(await ops.db.rows('payments').count()).toBe(0);
    expect(await ops.db.rows('receipts').count()).toBe(0);
  });

  it('recovers reservation response loss, render failure and a restart under the same number', async () => {
    const id = await save();
    const request = confirmed(await review(id));
    const renderer = render().mockRejectedValueOnce(
      new Error('Fictional render fault'),
    );
    const reserveInvoice = vi
      .fn(ledger.reserveInvoice)
      .mockImplementationOnce(async (value) => {
        await ledger.reserveInvoice(value);
        throw new LedgerError('transaction', true);
      });
    const finaliseOperationId = command().operationId;
    const session = invoiceIssuance(
      { ...ledger, reserveInvoice },
      { render: renderer },
    );
    await expect(
      session.issue(request, finaliseOperationId),
    ).rejects.toMatchObject({ code: 'transaction' });
    expect(renderer).not.toHaveBeenCalled();
    await expect(
      session.issue(request, finaliseOperationId),
    ).resolves.toMatchObject({ state: 'pending_pdf', invoice: { id } });
    const reloaded = invoiceIssuance(other, { render: renderer });
    const committed = await reloaded.retryPending(command(), id);
    expect(committed).toMatchObject({ state: 'issued', invoice: { id } });
    if (!('original' in committed)) throw new Error('Missing original');
    expect(await committed.original.blob.text()).toBe(await bytes().text());
    await expect(reloaded.retryPending(command(), id)).resolves.toMatchObject({
      state: 'issued',
    });
    expect(renderer).toHaveBeenCalledTimes(2);
    expect(await sequence()).toMatchObject({ next: 2 });
  });

  it('rolls back finalisation quota failure, retries identical prepared bytes and reconciles lost commit responses', async () => {
    const id = await save();
    const request = confirmed(await review(id));
    const renderer = render();
    const finalise = vi
      .fn(ledger.finalise)
      .mockImplementationOnce(ledger.finalise)
      .mockImplementationOnce(async (value) => {
        await ledger.finalise(value);
        throw new LedgerError('transaction', true);
      });
    const session = invoiceIssuance(
      { ...ledger, finalise },
      { render: renderer },
    );
    const issueOperation = command();
    const hook = ops.db.rows('document_blobs').hook('creating');
    const fail = () => {
      throw new DOMException('Fictional quota failure', 'QuotaExceededError');
    };
    hook.subscribe(fail);
    try {
      expect(
        await session.issue(request, issueOperation.operationId),
      ).toMatchObject({
        state: 'pending_pdf',
        invoice: { id },
        error: { code: 'quota' },
      });
    } finally {
      hook.unsubscribe(fail);
    }
    expect(await ops.db.rows('document_blobs').count()).toBe(0);
    const recovered = await session.retryPending(issueOperation, id);
    expect(recovered).toMatchObject({ state: 'issued', invoice: { id } });
    expect(renderer).toHaveBeenCalledOnce();
    expect(finalise.mock.calls[0]?.[0]).toEqual(finalise.mock.calls[1]?.[0]);
  });

  it('reports an issued invoice when its original cannot be opened after commit', async () => {
    const id = await save();
    const renderer = render();
    const error = new LedgerError('corrupt_record');
    const session = invoiceIssuance(
      {
        ...ledger,
        async finalise(value) {
          await ledger.finalise(value);
          throw error;
        },
        async original() {
          throw error;
        },
      },
      { render: renderer },
    );
    expect(
      await session.issue(confirmed(await review(id)), command().operationId),
    ).toMatchObject({ state: 'issued', error });
    expect(await detail(id)).toMatchObject({ state: 'issued' });
    expect(await sequence()).toMatchObject({ next: 2 });
  });

  it('returns a confirmed reservation during a read failure and recovers committed bytes after a later read failure', async () => {
    const id = await save();
    const request = confirmed(await review(id));
    const error = new LedgerError('storage_unavailable', true);
    const reading = vi.fn(ledger.invoiceDetail).mockRejectedValueOnce(error);
    const renderer = render();
    const finaliseOperationId = command().operationId;
    const session = invoiceIssuance(
      { ...ledger, invoiceDetail: reading },
      { render: renderer },
    );
    await expect(
      session.issue(request, finaliseOperationId),
    ).resolves.toMatchObject({
      state: 'reservation_unverified',
      id,
      error,
    });
    expect(renderer).not.toHaveBeenCalled();
    reading
      .mockImplementationOnce(ledger.invoiceDetail)
      .mockRejectedValueOnce(error);
    const result = await session.issue(request, finaliseOperationId);
    if (!('original' in result)) throw new Error('Missing committed original');
    expect(result.state).toBe('issued');
    expect(result.invoice.state).toBe('issued');
    expect(await result.original.blob.text()).toBe(await bytes().text());
    expect(await sequence()).toMatchObject({ next: 2 });
  });

  it('requires confirmation, rejects overlapping requests in one session and stops on generation mismatch', async () => {
    const id = await save();
    const request = confirmed(await review(id));
    let markStarted!: () => void;
    let finishRender!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const finish = new Promise<void>((resolve) => {
      finishRender = resolve;
    });
    const session = invoiceIssuance(ledger, {
      async render() {
        markStarted();
        await finish;
        return pdf();
      },
    });
    await expect(
      // @ts-expect-error A runtime caller can still omit explicit approval.
      session.issue({ ...request, confirmed: false }, command().operationId),
    ).rejects.toMatchObject({ code: 'validation' });
    expect(await sequence()).toBeUndefined();
    const issuance = session.issue(request, command().operationId);
    await started;
    try {
      await expect(session.retryPending(command(), id)).rejects.toMatchObject({
        code: 'conflict',
      });
      await expect(
        invoiceIssuance(other, { render: render() }).retryPending(
          {
            ...command(),
            generation: crypto.randomUUID(),
          },
          id,
        ),
      ).rejects.toMatchObject({ code: 'stale_generation' });
    } finally {
      finishRender();
      await issuance;
    }
  });

  it('does not publish a renderer payload version mismatch or resume an unnumbered draft', async () => {
    const id = await save();
    const session = invoiceIssuance(ledger, {
      // @ts-expect-error A renderer compiled against a different payload contract.
      async render() {
        return { ...pdf(), payloadVersion: 2 };
      },
    });
    await expect(session.retryPending(command(), id)).rejects.toMatchObject({
      code: 'invalid_state',
    });
    await expect(
      session.issue(confirmed(await review(id)), command().operationId),
    ).resolves.toMatchObject({
      state: 'pending_pdf',
      error: { code: 'validation', detail: 'renderer payload version' },
    });
    expect(await ops.db.rows('document_blobs').count()).toBe(0);
    expect(await sequence()).toMatchObject({ next: 2 });
  });

  it('gives racing renders the same original and rejects a late result after void', async () => {
    const id = await save();
    const reservation = await ledger.reserveInvoice({
      ...command(),
      ...(await review(id)),
    });
    const first = invoiceIssuance(ledger, { render: async () => pdf('first') });
    const second = invoiceIssuance(other, {
      render: async () => pdf('second'),
    });
    const [a, b] = await Promise.all([
      first.retryPending(command(), id),
      second.retryPending(command(), id),
    ]);
    if (!('original' in a) || !('original' in b))
      throw new Error('Missing originals');
    expect(a.original.metadata.id).toBe(reservation.documentId);
    expect(await a.original.blob.text()).toBe(await b.original.blob.text());
    const pending = await save();
    const late = invoiceIssuance(ledger, {
      async render() {
        await other.voidInvoice({
          ...command(),
          id: pending,
          expectedRevision: 1,
          reason: 'Fictional abandoned reservation',
        });
        return pdf();
      },
    });
    expect(
      await late.issue(confirmed(await review(pending)), command().operationId),
    ).toMatchObject({
      state: 'void',
      invoice: { id: pending, reason: 'Fictional abandoned reservation' },
    });
    expect(
      (await ledger.listInvoices(scope(), { state: 'void' })).items,
    ).toMatchObject([{ id: pending }]);
    expect(await sequence()).toMatchObject({ next: 3 });
    expect(await ops.db.rows('document_blobs').count()).toBe(1);
  });

  it('cancels an eligible invoice and duplicates into unnumbered ordinary history with business today', async () => {
    const id = await save({ notes: 'Fictional detail' });
    const issued = await invoiceIssuance(ledger, { render: render() }).issue(
      confirmed(await review(id)),
      command().operationId,
    );
    if (!('original' in issued)) throw new Error('Missing original');
    await ledger.cancelInvoice({
      ...command(),
      id,
      expectedRevision: 2,
      effectiveDate: '2026-06-12',
      reason: 'Fictional correction',
    });
    expect(
      (await ledger.listInvoices(scope(), { state: 'cancelled' })).items,
    ).toMatchObject([{ id, state: 'cancelled' }]);
    expect(
      await (
        await ledger.original(scope(), issued.original.metadata.id)
      ).blob.text(),
    ).toBe(await bytes().text());
    const copy = await ledger.duplicateDraft({
      ...command(),
      id,
      expectedRevision: 3,
    });
    expect(await detail(copy.id)).toMatchObject({
      state: 'draft',
      issueDate: '2026-06-12',
      total: '0.34',
      draft: {
        input: { notes: 'Fictional detail', origin: { kind: 'standard' } },
      },
    });
    expect((await detail(copy.id)).document).toBeUndefined();
    const unused = render();
    await expect(
      invoiceIssuance(ledger, { render: unused }).retryPending(command(), id),
    ).resolves.toMatchObject({ state: 'cancelled' });
    expect(unused).not.toHaveBeenCalled();
  });
});
