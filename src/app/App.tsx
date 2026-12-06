import { lazy } from 'react';
import {
  createHashRouter,
  createRoutesFromElements,
  Route,
  RouterProvider,
} from 'react-router';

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
const InvoiceLayout = lazy(() =>
  import('@/features/invoices/InvoicePages').then(({ InvoiceLayout }) => ({
    default: InvoiceLayout,
  })),
);
const InvoiceListPage = lazy(() =>
  import('@/features/invoices/InvoicePages').then(({ InvoiceListPage }) => ({
    default: InvoiceListPage,
  })),
);
const InvoiceDetailPage = lazy(
  () => import('@/features/invoices/InvoiceDetailPage'),
);
const InvoiceEditorPage = lazy(
  () => import('@/features/invoices/InvoiceEditorPage'),
);

const PaymentPages = lazy(() => import('@/features/payments/PaymentPages'));
const ProjectPages = lazy(() => import('@/features/projects/ProjectPages'));
const RecurringPages = lazy(
  () => import('@/features/recurring/RecurringPages'),
);

export function createAppRouter() {
  return createHashRouter(
    createRoutesFromElements(
      <Route element={<AppShell />}>
        {sections
          .slice(0, 4)
          .filter(
            ({ path }) =>
              path !== '/invoices' &&
              path !== '/receipts' &&
              path !== '/recurring',
          )
          .map((section) => (
            <Route
              key={section.path}
              path={section.path}
              element={
                <PlaceholderPage
                  title={section.label}
                  description={
                    'description' in section ? section.description : undefined
                  }
                />
              }
            />
          ))}
        <Route
          path="invoices"
          element={<InvoiceLayout />}
          errorElement={
            <div className="p-6">
              <h1>Invoices</h1>
              <p role="alert">The invoice page could not load.</p>
              <button
                className="button"
                onClick={() => window.location.reload()}
              >
                Reload page
              </button>
            </div>
          }
        >
          <Route index element={<InvoiceListPage />} />
          <Route path="new" element={<InvoiceEditorPage />} />
          <Route path="plan/:planId" element={<InvoiceListPage />} />
          <Route path="projects" element={<ProjectPages mode="list" />} />
          <Route path="projects/new" element={<ProjectPages mode="new" />} />
          <Route
            path="projects/:projectId"
            element={<ProjectPages mode="detail" />}
          />
          <Route
            path="projects/:projectId/edit"
            element={<ProjectPages mode="edit" />}
          />
          <Route
            path="projects/:projectId/stage/:stage"
            element={<ProjectPages mode="stage" />}
          />
          <Route
            path="projects/:projectId/stage/:stage/:draftId"
            element={<ProjectPages mode="stage" />}
          />
          <Route path=":id" element={<InvoiceDetailPage />} />
          <Route path=":id/edit" element={<InvoiceEditorPage />} />
        </Route>
        <Route path="recurring">
          <Route index element={<RecurringPages mode="list" />} />
          <Route path="new" element={<RecurringPages mode="new" />} />
          <Route path=":planId" element={<RecurringPages mode="detail" />} />
          <Route
            path=":planId/period/:index/draft"
            element={<RecurringPages mode="draft" />}
          />
          <Route
            path=":planId/period/:index/draft/:draftId"
            element={<RecurringPages mode="draft" />}
          />
        </Route>
        <Route path="receipts">
          <Route index element={<PaymentPages mode="list" />} />
          <Route path="new" element={<PaymentPages mode="new" />} />
          <Route path="new/:invoiceId" element={<PaymentPages mode="new" />} />
          <Route path=":paymentId" element={<PaymentPages mode="detail" />} />
          <Route path="plan/:planId" element={<PaymentPages mode="list" />} />
          <Route
            path="plan/:planId/new"
            element={<PaymentPages mode="new" />}
          />
          <Route
            path="project/:projectId"
            element={<PaymentPages mode="list" />}
          />
        </Route>
        <Route path="settings">
          <Route index element={<SettingsPage />} />
          <Route path="business" element={<BusinessSettingsPage />} />
          <Route path="documents" element={<DocumentSettingsPage />} />
          <Route path="numbering" element={<NumberingPage />} />
          <Route path="storage" element={<StoragePage />} />
          <Route path="services" element={<DirectoryLayout kind="service" />}>
            <Route index element={<DirectoryListPage />} />
            <Route path="new" element={<DirectoryRecordPage mode="new" />} />
            <Route path=":id" element={<DirectoryRecordPage mode="view" />} />
            <Route
              path=":id/edit"
              element={<DirectoryRecordPage mode="edit" />}
            />
          </Route>
        </Route>
        <Route path="customers" element={<DirectoryLayout kind="customer" />}>
          <Route index element={<DirectoryListPage />} />
          <Route path="new" element={<DirectoryRecordPage mode="new" />} />
          <Route path=":id" element={<DirectoryRecordPage mode="view" />} />
          <Route
            path=":id/edit"
            element={<DirectoryRecordPage mode="edit" />}
          />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>,
    ),
  );
}

export function App({
  workspaceFactory,
  router,
}: {
  workspaceFactory?: WorkspaceFactory;
  router: ReturnType<typeof createAppRouter>;
}) {
  return (
    <LedgerProvider factory={workspaceFactory}>
      <AppearanceProvider>
        <RouterProvider router={router} />
      </AppearanceProvider>
    </LedgerProvider>
  );
}
