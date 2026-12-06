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
import { emptyShellWorkspace } from './workspace-fixture.test-helper';

const sectionNames = [
  'Overview',
  'Invoices',
  'Receipts',
  'Recurring',
  'Customers',
  'Settings',
];
const workspaceFactory = emptyShellWorkspace;
const appearanceKey = 'invoice-generator.appearance';
const sidebarKey = 'invoice-generator.sidebar';

beforeEach(() => {
  window.history.replaceState(null, '', '/#/');
  window.localStorage.clear();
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

function nav() {
  return within(screen.getByRole('navigation', { name: 'Primary' }));
}

function appearanceSelect() {
  return within(screen.getByRole('banner')).getByRole<HTMLSelectElement>(
    'combobox',
    { name: 'Appearance' },
  );
}

async function selectAppearance(value: string) {
  await waitFor(() => expect(appearanceSelect().disabled).toBe(false));
  fireEvent.change(appearanceSelect(), { target: { value } });
}

function mockSystemAppearance(initialDark: boolean) {
  const media = Object.assign(new EventTarget(), { matches: initialDark });
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) =>
      query === '(prefers-color-scheme: dark)'
        ? media
        : Object.assign(new EventTarget(), { matches: false }),
    ),
  );
  return (dark: boolean) => {
    media.matches = dark;
    act(() => {
      media.dispatchEvent(new Event('change'));
    });
  };
}

it('uses the same shell and indicates the current page across all six sections', async () => {
  render(<App router={testRouter()} workspaceFactory={workspaceFactory} />);
  const main = screen.getByRole('main');
  expect(
    nav()
      .getAllByRole('link')
      .map((link) => link.textContent),
  ).toEqual(sectionNames);
  expect(
    await within(main).findByRole('heading', { level: 1, name: 'Overview' }),
  ).toBeTruthy();

  for (const name of sectionNames) {
    const link = nav().getByRole('link', { name });
    fireEvent.click(link);
    await within(main).findByRole('heading', { level: 1, name });
    expect(nav().getByRole('link', { name, current: 'page' })).toBe(link);
    expect(nav().getAllByRole('link', { current: 'page' })).toHaveLength(1);
    expect(screen.getByRole('main')).toBe(main);
  }
});

it('preserves accessible link names and restores the sidebar preference', () => {
  const { unmount } = render(
    <App router={testRouter()} workspaceFactory={workspaceFactory} />,
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Collapse sidebar', expanded: true }),
  );

  for (const name of sectionNames) {
    expect(nav().getByRole('link', { name })).toBeTruthy();
  }
  expect(window.localStorage.getItem(sidebarKey)).toBe('collapsed');
  unmount();

  render(<App router={testRouter()} workspaceFactory={workspaceFactory} />);
  fireEvent.click(
    screen.getByRole('button', { name: 'Expand sidebar', expanded: false }),
  );
  expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeTruthy();
  expect(window.localStorage.getItem(sidebarKey)).toBe('expanded');
});

it('defaults to System and responds to live system changes only in System mode', async () => {
  const changeSystemAppearance = mockSystemAppearance(true);
  render(<App router={testRouter()} workspaceFactory={workspaceFactory} />);

  expect(appearanceSelect().value).toBe('system');
  expect(document.documentElement.dataset.theme).toBe('dark');
  changeSystemAppearance(false);
  expect(document.documentElement.dataset.theme).toBe('light');

  await selectAppearance('dark');
  changeSystemAppearance(false);
  expect(document.documentElement.dataset.theme).toBe('dark');
  await selectAppearance('light');
  changeSystemAppearance(true);
  expect(document.documentElement.dataset.theme).toBe('light');
  await selectAppearance('system');
  expect(document.documentElement.dataset.theme).toBe('dark');
});

it.each(['light', 'dark', 'system'])(
  'persists the %s appearance across mounts',
  async (appearance) => {
    const { unmount } = render(
      <App router={testRouter()} workspaceFactory={workspaceFactory} />,
    );
    await selectAppearance(appearance);
    expect(window.localStorage.getItem(appearanceKey)).toBe(appearance);
    unmount();

    render(<App router={testRouter()} workspaceFactory={workspaceFactory} />);
    expect(appearanceSelect().value).toBe(appearance);
  },
);

it('keeps the two appearance selectors in sync', async () => {
  window.history.replaceState(null, '', '/#/settings');
  render(<App router={testRouter()} workspaceFactory={workspaceFactory} />);
  const settingsSelect = await within(
    screen.getByRole('main'),
  ).findByRole<HTMLSelectElement>('combobox', { name: 'Appearance' });
  fireEvent.change(settingsSelect, { target: { value: 'dark' } });
  expect(appearanceSelect().value).toBe('dark');
  await selectAppearance('light');
  expect(settingsSelect.value).toBe('light');
});

it('ignores malformed appearance and sidebar values', () => {
  mockSystemAppearance(true);
  window.localStorage.setItem(appearanceKey, '{"theme":"light"}');
  window.localStorage.setItem(sidebarKey, 'unknown');
  render(<App router={testRouter()} workspaceFactory={workspaceFactory} />);
  expect(appearanceSelect().value).toBe('system');
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeTruthy();
});

it('supports both preferences for the session when browser storage is inaccessible', async () => {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('Storage is unavailable', 'SecurityError');
  });
  render(<App router={testRouter()} workspaceFactory={workspaceFactory} />);
  expect(appearanceSelect().value).toBe('system');
  await selectAppearance('dark');
  expect(document.documentElement.dataset.theme).toBe('dark');
  fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
  expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeTruthy();
});
