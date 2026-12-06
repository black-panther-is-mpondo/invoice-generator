import { HashRouter, Route, Routes } from 'react-router';

import { AppShell } from '@/app/layouts/AppShell';
import { AppearanceProvider } from '@/app/providers/AppearanceProvider';
import { sections } from '@/app/sections';
import { PageContainer } from '@/components/layout/PageContainer';
import { NotFoundPage, SettingsPage } from '@/features/SectionPages';

export function App() {
  return (
    <AppearanceProvider>
      <HashRouter>
        <Routes>
          <Route element={<AppShell />}>
            {sections.map((section) => {
              const page =
                section.path === '/settings' ? (
                  <SettingsPage />
                ) : (
                  <PageContainer
                    title={section.label}
                    description={section.description}
                  />
                );

              return section.path === '/' ? (
                <Route index key={section.path} element={page} />
              ) : (
                <Route key={section.path} path={section.path} element={page} />
              );
            })}
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </HashRouter>
    </AppearanceProvider>
  );
}
