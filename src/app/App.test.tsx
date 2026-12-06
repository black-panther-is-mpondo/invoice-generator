// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { App } from '@/app/App';

const sectionNames = [
  'Overview',
  'Invoices',
  'Receipts',
  'Recurring',
  'Customers',
  'Settings',
];
const appearanceKey = 'invoice-generator.appearance';
const sidebarKey = 'invoice-generator.sidebar';

beforeEach(() => {
  window.history.replaceState(null, '', '/#/');
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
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

function selectAppearance(value: string) {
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
  render(<App />);
  const main = screen.getByRole('main');
  expect(
    nav()
      .getAllByRole('link')
      .map((link) => link.textContent),
  ).toEqual(sectionNames);
  expect(
    within(main).getByRole('heading', { level: 1, name: 'Overview' }),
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
  const { unmount } = render(<App />);
  fireEvent.click(
    screen.getByRole('button', { name: 'Collapse sidebar', expanded: true }),
  );

  for (const name of sectionNames) {
    expect(nav().getByRole('link', { name })).toBeTruthy();
  }
  expect(window.localStorage.getItem(sidebarKey)).toBe('collapsed');
  unmount();

  render(<App />);
  fireEvent.click(
    screen.getByRole('button', { name: 'Expand sidebar', expanded: false }),
  );
  expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeTruthy();
  expect(window.localStorage.getItem(sidebarKey)).toBe('expanded');
});

it('defaults to System and responds to live system changes only in System mode', () => {
  const changeSystemAppearance = mockSystemAppearance(true);
  render(<App />);

  expect(appearanceSelect().value).toBe('system');
  expect(document.documentElement.dataset.theme).toBe('dark');
  changeSystemAppearance(false);
  expect(document.documentElement.dataset.theme).toBe('light');

  selectAppearance('dark');
  changeSystemAppearance(false);
  expect(document.documentElement.dataset.theme).toBe('dark');
  selectAppearance('light');
  changeSystemAppearance(true);
  expect(document.documentElement.dataset.theme).toBe('light');
  selectAppearance('system');
  expect(document.documentElement.dataset.theme).toBe('dark');
});

it.each(['light', 'dark', 'system'])(
  'persists the %s appearance across mounts',
  (appearance) => {
    const { unmount } = render(<App />);
    selectAppearance(appearance);
    expect(window.localStorage.getItem(appearanceKey)).toBe(appearance);
    unmount();

    render(<App />);
    expect(appearanceSelect().value).toBe(appearance);
  },
);

it('keeps the two appearance selectors in sync', () => {
  window.history.replaceState(null, '', '/#/settings');
  render(<App />);
  const settingsSelect = within(
    screen.getByRole('main'),
  ).getByRole<HTMLSelectElement>('combobox', { name: 'Appearance' });
  fireEvent.change(settingsSelect, { target: { value: 'dark' } });
  expect(appearanceSelect().value).toBe('dark');
  selectAppearance('light');
  expect(settingsSelect.value).toBe('light');
});

it('ignores malformed appearance and sidebar values', () => {
  mockSystemAppearance(true);
  window.localStorage.setItem(appearanceKey, '{"theme":"light"}');
  window.localStorage.setItem(sidebarKey, 'unknown');
  render(<App />);
  expect(appearanceSelect().value).toBe('system');
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeTruthy();
});

it('supports both preferences for the session when browser storage is inaccessible', () => {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('Storage is unavailable', 'SecurityError');
  });
  render(<App />);
  expect(appearanceSelect().value).toBe('system');
  selectAppearance('dark');
  expect(document.documentElement.dataset.theme).toBe('dark');
  fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
  expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeTruthy();
});
