// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { LedgerError } from '@/application/ledger';
import type { InvoiceWorkspace } from '@/application/ledger';
import { workspaceCommand } from '@/application/workspace';
import { App, createAppRouter } from './App';
import { testWorkspace } from './workspace-fixture.test-helper';

// fake-indexeddb uses Node's structuredClone, which preserves native Blob bytes.
vi.hoisted(async () => {
  const { Blob } =
    await vi.importActual<Pick<typeof globalThis, 'Blob'>>('node:buffer');
  vi.stubGlobal('Blob', Blob);
});
afterAll(() => vi.unstubAllGlobals());

const routers: ReturnType<typeof createAppRouter>[] = [];
afterEach(() => {
  cleanup();
  for (const router of routers.splice(0)) router.dispose();
  window.localStorage.clear();
});

it('preserves form values and the exact save operation after a lost commit response', async () => {
  const { workspace } = testWorkspace();
  await workspace.ledger.open();
  const data = await workspace.ledger.bootstrap({
    profile: { name: 'Fictional Invoice Studio', timezone: 'UTC' },
  });
  await workspace.ledger.saveCustomer({
    ...workspaceCommand(data),
    value: { name: 'Fictional Example Customer' },
  });
  const invoices = await workspace.invoices();
  const save = vi
    .fn(invoices.saveDraft)
    .mockImplementationOnce(async (input) => {
      await invoices.saveDraft(input);
      throw new LedgerError('transaction', true);
    });
  workspace.invoices = async (): Promise<InvoiceWorkspace> => ({
    ...invoices,
    saveDraft: save,
  });
  window.history.replaceState(null, '', '/#/invoices/new');
  const router = createAppRouter();
  routers.push(router);
  render(<App router={router} workspaceFactory={() => workspace} />);

  fireEvent.click(
    await screen.findByRole('button', { name: 'Choose customer' }),
  );
  const picker = within(await screen.findByRole('dialog'));
  fireEvent.click(
    await picker.findByRole('button', { name: 'Fictional Example Customer' }),
  );
  const description = screen.getByLabelText<HTMLInputElement>(
    'Description for line 1',
  );
  const rate = screen.getByLabelText<HTMLInputElement>('Unit rate for line 1');
  fireEvent.change(description, { target: { value: 'Fictional work' } });
  fireEvent.change(rate, { target: { value: '0.335000' } });
  // The customer lookup completes after its selection dialog closes.
  await screen.findAllByText('Fictional Example Customer');
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  const retry = await screen.findByRole('button', { name: 'Retry same save' });
  expect(rate.value).toBe('0.335000');
  expect(rate.matches(':disabled')).toBe(true);
  fireEvent.click(retry);
  await screen.findByText('Draft saved.');
  expect(save.mock.calls[0]?.[0]).toBe(save.mock.calls[1]?.[0]);
  expect(save.mock.calls[0]?.[0].value.lines[0]?.unitRate).toBe('0.335000');
  expect(
    (await invoices.listInvoices({ businessId: data.business.id })).items,
  ).toMatchObject([{ state: 'draft', total: '0.34' }]);
  fireEvent.click(screen.getByRole('button', { name: 'Review saved draft' }));
  const review = within(
    await screen.findByRole('dialog', { name: 'Review saved draft' }),
  );
  expect(
    review.getByRole<HTMLButtonElement>('button', { name: 'Issue invoice' })
      .disabled,
  ).toBe(true);
  expect(review.getAllByText('ZAR 0,34', { exact: true })).toHaveLength(3);
});

it.each([true, false])(
  'protects numbered records during ordinary lifecycle correction (issued=%s)',
  async (issued) => {
    const { workspace, ledger } = testWorkspace();
    await ledger.open();
    const data = await ledger.bootstrap({
      profile: { name: 'Fictional Invoice Studio', timezone: 'UTC' },
    });
    const command = () => workspaceCommand(data);
    const scope = { businessId: data.business.id };
    const customer = await ledger.saveCustomer({
      ...command(),
      value: { name: 'Fictional Numbered Client' },
    });
    const draft = await ledger.saveDraft({
      ...command(),
      value: {
        customerId: customer.id,
        origin: { kind: 'standard' },
        currencyCode: 'ZAR',
        issueDate: '2026-01-01',
        lines: [
          { description: 'Fictional item', quantity: '1', unitRate: '2.125' },
        ],
        discount: { kind: 'none' },
      },
    });
    const reserved = await ledger.reserveInvoice({
      ...command(),
      ...(await ledger.reviewInvoice(scope, draft.id)),
    });
    if (issued)
      await ledger.finalise({
        ...command(),
        id: reserved.documentId!,
        expectedRevision: 0,
        payloadVersion: 1,
        blob: new Blob(['%PDF-1.7\nFictional component original'], {
          type: 'application/pdf',
        }),
      });
    await ledger.saveCustomer({
      ...command(),
      record: { id: customer.id, expectedRevision: 0 },
      value: { name: 'Fictional Current Client' },
    });
    window.history.replaceState(null, '', '/#/invoices/' + draft.id);
    const router = createAppRouter();
    routers.push(router);
    render(<App router={router} workspaceFactory={() => workspace} />);
    const action = issued ? 'Cancel invoice' : 'Void reservation';
    fireEvent.click(await screen.findByRole('button', { name: action }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(
      dialog.getByRole<HTMLButtonElement>('button', { name: action }).disabled,
    ).toBe(true);
    fireEvent.change(dialog.getByLabelText('Reason'), {
      target: { value: 'Fictional correction' },
    });
    fireEvent.click(dialog.getByRole('button', { name: action }));
    await screen.findByText(
      issued ? 'Invoice cancelled.' : 'Reservation voided.',
    );
    expect(
      screen.getByRole('heading', { name: 'Fictional Numbered Client' }),
    ).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Edit draft' })).toBeNull();
    expect((await ledger.invoiceDetail(scope, draft.id)).reason).toBe(
      'Fictional correction',
    );
    if (issued)
      expect(
        screen.getByRole('button', { name: 'Download original PDF' }),
      ).toBeTruthy();
  },
);

it('requires a new saved review after another client changes the displayed customer', async () => {
  const { workspace, ledger, broadcast } = testWorkspace();
  await ledger.open();
  const data = await ledger.bootstrap({
    profile: { name: 'Fictional Invoice Studio', timezone: 'UTC' },
  });
  const command = () => workspaceCommand(data);
  const customer = await ledger.saveCustomer({
    ...command(),
    value: { name: 'Fictional Reviewed Client' },
  });
  const draft = await ledger.saveDraft({
    ...command(),
    value: {
      customerId: customer.id,
      origin: { kind: 'standard' },
      currencyCode: 'ZAR',
      issueDate: '2026-01-01',
      lines: [
        { description: 'Fictional item', quantity: '1', unitRate: '2.125' },
      ],
      discount: { kind: 'none' },
    },
  });
  window.history.replaceState(null, '', '/#/invoices/' + draft.id);
  const router = createAppRouter();
  routers.push(router);
  render(<App router={router} workspaceFactory={() => workspace} />);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Review saved draft' }),
  );
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText('Fictional Reviewed Client')).toBeTruthy();
  await act(async () => {
    await ledger.saveCustomer({
      ...command(),
      record: { id: customer.id, expectedRevision: 0 },
      value: { name: 'Fictional Updated Client' },
    });
    broadcast();
  });
  expect(await dialog.findByRole('alert')).toHaveProperty(
    'textContent',
    expect.stringContaining('open a fresh review'),
  );
  expect(dialog.getByText('Fictional Reviewed Client')).toBeTruthy();
  expect(
    dialog.getByRole<HTMLButtonElement>('button', { name: 'Issue invoice' })
      .disabled,
  ).toBe(true);
});
