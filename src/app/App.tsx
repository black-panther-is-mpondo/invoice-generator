import { lazy } from 'react';
import { HashRouter, Route, Routes } from 'react-router';

import { AppShell } from '@/app/layouts/AppShell';
import { AppearanceProvider } from '@/app/providers/AppearanceProvider';
import { LedgerProvider } from '@/app/providers/LedgerProvider';
import type { WorkspaceFactory } from '@/app/providers/ledger-context';
import { sections } from '@/app/sections';
import { NotFoundPage, PlaceholderPage } from '@/features/SectionPages';

const SettingsPage = lazy(() =>
  import('@/features/settings/SettingsPages').then((module) => ({
    default: module.SettingsPage,
  })),
);
const BusinessSettingsPage = lazy(() =>
  import('@/features/settings/SettingsPages').then((module) => ({
    default: module.BusinessSettingsPage,
  })),
);
const DocumentSettingsPage = lazy(() =>
  import('@/features/settings/SettingsPages').then((module) => ({
    default: module.DocumentSettingsPage,
  })),
);
const NumberingPage = lazy(() =>
  import('@/features/settings/NumberingPage').then((module) => ({
    default: module.NumberingPage,
  })),
);
const StoragePage = lazy(() =>
  import('@/features/settings/StoragePage').then((module) => ({
    default: module.StoragePage,
  })),
);
const DirectoryLayout = lazy(() =>
  import('@/features/directory/DirectoryPages').then((module) => ({
    default: module.DirectoryLayout,
  })),
);
const DirectoryListPage = lazy(() =>
  import('@/features/directory/DirectoryPages').then((module) => ({
    default: module.DirectoryListPage,
  })),
);
const DirectoryRecordPage = lazy(() =>
  import('@/features/directory/DirectoryPages').then((module) => ({
    default: module.DirectoryRecordPage,
  })),
);

export function App({
  workspaceFactory,
}: { workspaceFactory?: WorkspaceFactory } = {}) {
  return (
    <LedgerProvider factory={workspaceFactory}>
      <AppearanceProvider>
        <HashRouter>
          <Routes>
            <Route element={<AppShell />}>
              {sections.slice(0, 4).map((section) => (
                <Route
                  key={section.path}
                  path={section.path}
                  element={
                    <PlaceholderPage
                      title={section.label}
                      description={
                        'description' in section
                          ? section.description
                          : undefined
                      }
                    />
                  }
                />
              ))}
              <Route path="settings">
                <Route index element={<SettingsPage />} />
                <Route path="business" element={<BusinessSettingsPage />} />
                <Route path="documents" element={<DocumentSettingsPage />} />
                <Route path="numbering" element={<NumberingPage />} />
                <Route path="storage" element={<StoragePage />} />
                <Route
                  path="services"
                  element={<DirectoryLayout kind="service" />}
                >
                  <Route index element={<DirectoryListPage />} />
                  <Route
                    path="new"
                    element={<DirectoryRecordPage mode="new" />}
                  />
                  <Route
                    path=":id"
                    element={<DirectoryRecordPage mode="view" />}
                  />
                  <Route
                    path=":id/edit"
                    element={<DirectoryRecordPage mode="edit" />}
                  />
                </Route>
              </Route>
              <Route
                path="customers"
                element={<DirectoryLayout kind="customer" />}
              >
                <Route index element={<DirectoryListPage />} />
                <Route
                  path="new"
                  element={<DirectoryRecordPage mode="new" />}
                />
                <Route
                  path=":id"
                  element={<DirectoryRecordPage mode="view" />}
                />
                <Route
                  path=":id/edit"
                  element={<DirectoryRecordPage mode="edit" />}
                />
              </Route>
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </HashRouter>
      </AppearanceProvider>
    </LedgerProvider>
  );
}
