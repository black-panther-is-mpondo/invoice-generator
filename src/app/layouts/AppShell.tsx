import { FileText, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { matchPath, Outlet, useLocation } from 'react-router';

import { useAppearance } from '@/app/providers/appearance-context';
import { sections } from '@/app/sections';
import { AppearanceSelect } from '@/components/layout/AppearanceSelect';
import { NavigationDrawer } from '@/components/layout/NavigationDrawer';
import { PrimaryNavigation } from '@/components/layout/PrimaryNavigation';
import { IconButton } from '@/components/ui/IconButton';
import {
  readPreference,
  writePreference,
} from '@/shared/interface-preferences';

export function AppShell() {
  const [collapsed, setCollapsed] = useState(
    () => readPreference('sidebar') === 'collapsed',
  );
  const mainRef = useRef<HTMLElement>(null);
  const desktopToggleRef = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();
  const appearance = useAppearance();
  const section = sections.find(
    ({ path }) =>
      matchPath(path, pathname) ||
      (['/customers', '/settings', '/invoices'].includes(path) &&
        pathname.startsWith(path + '/')),
  );
  const title = section?.label ?? 'Page not found';
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  useEffect(() => {
    document.title = `${title} · Invoice Generator`;
  }, [title]);

  function toggleSidebar() {
    const next = !collapsed;
    setCollapsed(next);
    writePreference('sidebar', next ? 'collapsed' : 'expanded');
  }

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[auto_minmax(0,1fr)]">
      <a
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-4"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          mainRef.current?.focus();
        }}
      >
        Skip to content
      </a>
      <aside
        id="desktop-sidebar"
        className={`sticky top-0 hidden h-dvh overflow-y-auto border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:block ${collapsed ? 'w-16' : 'w-58'}`}
      >
        <div
          className={`flex h-14 items-center gap-2.5 border-b border-sidebar-border ${collapsed ? 'justify-center' : 'px-4'}`}
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-sidebar-accent">
            <FileText aria-hidden="true" className="size-[18px]" />
          </span>
          <span
            className={
              collapsed ? 'sr-only' : 'text-sm font-semibold tracking-tight'
            }
          >
            Invoice Generator
          </span>
        </div>
        <PrimaryNavigation currentPath={section?.path} collapsed={collapsed} />
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-10 flex min-h-14 items-center justify-between gap-3 border-b border-border bg-card px-3 text-card-foreground sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <NavigationDrawer
              currentPath={section?.path}
              desktopToggleRef={desktopToggleRef}
            />
            <IconButton
              ref={desktopToggleRef}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
              aria-controls="desktop-sidebar"
              onClick={toggleSidebar}
              className="hidden md:inline-grid"
            >
              <ToggleIcon aria-hidden="true" />
            </IconButton>
            <span
              className="hidden h-5 w-px shrink-0 bg-border sm:block"
              aria-hidden="true"
            />
            <span className="truncate text-sm font-medium">{title}</span>
          </div>
          <AppearanceSelect />
        </header>
        <main
          id="main-content"
          ref={mainRef}
          tabIndex={-1}
          className="scroll-mt-16"
        >
          {appearance.error && (
            <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 pt-4 sm:px-8">
              <p role="alert" className="text-destructive">
                {appearance.error}
              </p>
              {appearance.retry && (
                <button
                  className="button button-secondary"
                  onClick={appearance.retry}
                >
                  Retry appearance save
                </button>
              )}
            </div>
          )}
          <Suspense
            fallback={
              <p className="px-4 py-8 text-muted-foreground" role="status">
                Loading page…
              </p>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
