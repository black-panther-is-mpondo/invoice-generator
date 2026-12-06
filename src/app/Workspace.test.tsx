// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { App, createAppRouter } from '@/app/App';
import { LedgerError } from '@/application/ledger';
import { workspaceCommand } from '@/application/workspace';
import { testWorkspace } from './workspace-fixture.test-helper';

const fixtureProfile = { name: 'Fictional Studio', timezone: 'Asia/Tokyo' };

beforeEach(() => {
  window.history.replaceState(null, '', '/#/settings');
  localStorage.clear();
});

const routers: ReturnType<typeof createAppRouter>[] = [];
function testRouter() {
  const router = createAppRouter();
  routers.push(router);
  return router;
}
afterEach(() => {
  cleanup();
  for (const router of routers.splice(0)) router.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
});

function appearance() {
  return within(screen.getByRole('banner')).getByLabelText<HTMLSelectElement>(
    'Appearance',
  );
}

it('keeps an app-open reconciliation failure visible until reconciliation is retried', async () => {
  const { workspace, broadcast } = testWorkspace();
  await workspace.ledger.open();
  await workspace.ledger.bootstrap({ profile: fixtureProfile });
  const reconcile = vi
    .fn<NonNullable<typeof workspace.reconcileOnOpen>>()
    .mockRejectedValueOnce(new LedgerError('storage_unavailable'))
    .mockResolvedValue(undefined);
  workspace.reconcileOnOpen = reconcile;

  render(<App router={testRouter()} workspaceFactory={() => workspace} />);
  const retry = await screen.findByRole('button', {
    name: 'Retry opening local storage',
  });
  await act(async () => broadcast());
  expect(retry.isConnected).toBe(true);
  expect(reconcile).toHaveBeenCalledTimes(1);
  fireEvent.click(retry);
  await waitFor(() => expect(retry.isConnected).toBe(false));
  expect(reconcile).toHaveBeenCalledTimes(2);
});

it('does not bootstrap on read and retains the chosen interface preference on explicit setup', async () => {
  const { workspace } = testWorkspace();
  const bootstrap = vi.spyOn(workspace.ledger, 'bootstrap');
  render(<App router={testRouter()} workspaceFactory={() => workspace} />);
  const name = await screen.findByLabelText('Business name');
  expect(bootstrap).not.toHaveBeenCalled();
  expect(await workspace.ledger.context()).toBeUndefined();
  fireEvent.change(appearance(), { target: { value: 'dark' } });
  fireEvent.change(name, { target: { value: '  Fictional Studio  ' } });
  const zone = screen.getByLabelText('Time zone');
  fireEvent.change(zone, { target: { value: '+05:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create business' }));
  expect((await screen.findByRole('alert')).textContent).toContain('IANA');
  expect(bootstrap).not.toHaveBeenCalled();
  fireEvent.change(zone, { target: { value: 'Asia/Tokyo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create business' }));
  await screen.findByText('Business created.');
  expect((await workspace.ledger.context())?.business).toMatchObject(
    fixtureProfile,
  );
  expect((await workspace.ledger.context())?.settings).toMatchObject({
    appearance: 'dark',
    currencyCode: 'ZAR',
    locale: 'en-ZA',
    termDays: 2,
  });
});

it('keeps a dirty setup form when another tab creates the business and reports the existing one', async () => {
  const { workspace, broadcast } = testWorkspace();
  render(<App router={testRouter()} workspaceFactory={() => workspace} />);
  const field = await screen.findByLabelText<HTMLInputElement>('Business name');
  fireEvent.change(field, { target: { value: 'Another Fictional Studio' } });
  await act(async () => {
    await workspace.ledger.bootstrap({ profile: fixtureProfile });
    broadcast();
  });
  expect(field.value).toBe('Another Fictional Studio');
  fireEvent.click(screen.getByRole('button', { name: 'Create business' }));
  await screen.findByText('An existing business was found and opened.');
  expect((await workspace.ledger.context())?.business.name).toBe(
    fixtureProfile.name,
  );
});

it('retains exact request, stable operation ID and international form values after an uncertain response', async () => {
  const { workspace } = testWorkspace();
  const { ledger } = workspace;
  await ledger.open();
  await ledger.bootstrap({
    profile: { ...fixtureProfile, address: 'Original address' },
  });
  const save = ledger.updateBusiness.bind(ledger);
  const update = vi
    .spyOn(ledger, 'updateBusiness')
    .mockImplementationOnce(async (request) => {
      await save(request);
      throw new LedgerError('transaction', true);
    });
  window.history.replaceState(null, '', '/#/settings/business');
  render(<App router={testRouter()} workspaceFactory={() => workspace} />);
  const phone =
    await screen.findByLabelText<HTMLInputElement>('Phone (optional)');
  fireEvent.change(phone, { target: { value: '  +81 (03) 5550 0101  ' } });
  fireEvent.change(screen.getByLabelText('Email (optional)'), {
    target: { value: '名前@例え.テスト' },
  });
  fireEvent.change(screen.getByLabelText('Address (optional)'), {
    target: { value: '   ' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Save business profile' }),
  );
  const retry = await screen.findByRole('button', {
    name: 'Retry same request',
  });
  expect(phone.value).toContain('+81');
  expect(phone.matches(':disabled')).toBe(true);
  fireEvent.click(retry);
  await screen.findByText('Business profile saved.');
  expect(update).toHaveBeenCalledTimes(2);
  expect(update.mock.calls[0]?.[0]).toBe(update.mock.calls[1]?.[0]);
  expect((await ledger.context())?.business).toMatchObject({
    phone: '+81 (03) 5550 0101',
    email: '名前@例え.テスト',
    address: undefined,
    revision: 1,
  });
});

it('keeps an edited field and the previous persisted record when quota prevents a write', async () => {
  const { workspace } = testWorkspace();
  await workspace.ledger.open();
  await workspace.ledger.bootstrap({ profile: fixtureProfile });
  vi.spyOn(workspace.ledger, 'updateBusiness').mockRejectedValue(
    new LedgerError('quota', true),
  );
  window.history.replaceState(null, '', '/#/settings/business');
  render(<App router={testRouter()} workspaceFactory={() => workspace} />);
  const name = await screen.findByLabelText<HTMLInputElement>('Business name');
  fireEvent.change(name, { target: { value: 'Uncommitted Example' } });
  fireEvent.click(
    screen.getByRole('button', { name: 'Save business profile' }),
  );
  await screen.findByText(/run out of storage/);
  expect(name.value).toBe('Uncommitted Example');
  expect((await workspace.ledger.context())?.business.name).toBe(
    fixtureProfile.name,
  );
  expect(screen.queryByText('Business profile saved.')).toBeNull();
});

it('uses saved ledger appearance with a blocked cache, and prevents overlapping writes', async () => {
  const { workspace, broadcast } = testWorkspace();
  const { ledger } = workspace;
  await ledger.open();
  await ledger.bootstrap({ profile: fixtureProfile, appearance: 'dark' });
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('Blocked', 'SecurityError');
  });
  const save = ledger.updateAppearance.bind(ledger);
  let release: () => void = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const update = vi
    .spyOn(ledger, 'updateAppearance')
    .mockImplementationOnce(async (request) => {
      await wait;
      return save(request);
    });
  render(<App router={testRouter()} workspaceFactory={() => workspace} />);
  await waitFor(() => expect(appearance().value).toBe('dark'));
  fireEvent.change(appearance(), { target: { value: 'light' } });
  expect(appearance().disabled).toBe(true);
  fireEvent.change(appearance(), { target: { value: 'system' } });
  expect(update).toHaveBeenCalledTimes(1);
  await act(async () => release());
  await waitFor(() => expect(appearance().value).toBe('light'));
  const data = (await ledger.context())!;
  await act(async () => {
    await save({
      ...workspaceCommand(data),
      expectedRevision: data.settings.revision,
      appearance: 'system',
    });
    broadcast();
  });
  await waitFor(() => expect(appearance().value).toBe('system'));
});

it.each([
  [
    'storage_unavailable',
    'Local storage is unavailable',
    'Retry opening local storage',
  ],
  ['blocked', 'Another tab is blocking', 'Retry opening local storage'],
  ['upgrade', 'could not be opened or upgraded', 'Retry opening local storage'],
  ['corrupt_record', 'could not be verified', 'Retry opening local storage'],
  ['reload_required', 'database version changed', 'Reload page'],
] as const)(
  'shows %s without treating it as first use',
  async (code, error, action) => {
    const { workspace } = testWorkspace();
    vi.spyOn(workspace.ledger, 'open').mockRejectedValue(
      new LedgerError(code, true),
    );
    render(<App router={testRouter()} workspaceFactory={() => workspace} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(error);
    expect(screen.getByRole('button', { name: action })).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Create business' }),
    ).toBeNull();
    expect(
      within(screen.getByRole('navigation', { name: 'Primary' })).getByRole(
        'link',
        { name: 'Customers' },
      ),
    ).toBeTruthy();
  },
);

it('requests persistence only on user action and explains denial', async () => {
  window.history.replaceState(null, '', '/#/settings/storage');
  const { workspace } = testWorkspace();
  const persist = vi.spyOn(workspace, 'persist');
  render(<App router={testRouter()} workspaceFactory={() => workspace} />);
  const request = await screen.findByRole('button', {
    name: 'Request persistent storage',
  });
  expect(persist).not.toHaveBeenCalled();
  fireEvent.click(request);
  await screen.findByText('The browser did not grant persistence.');
  expect(persist).toHaveBeenCalledTimes(1);
});
