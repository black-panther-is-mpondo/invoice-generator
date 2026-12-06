import { Link } from 'react-router';

import { AppearanceSelect } from '@/components/layout/AppearanceSelect';
import { PageContainer } from '@/components/layout/PageContainer';

export function SettingsPage() {
  return (
    <PageContainer
      title="Settings"
      description="Manage your workspace preferences."
    >
      <section
        aria-labelledby="interface-heading"
        className="max-w-xl space-y-4 rounded-lg border border-border bg-card p-4 text-card-foreground sm:p-6"
      >
        <div className="space-y-1">
          <h2 id="interface-heading" className="text-base font-semibold">
            Interface
          </h2>
          <p className="text-sm leading-6 text-muted-foreground">
            Choose Light, Dark or System to follow your device. Your choice is
            saved in this browser.
          </p>
        </div>
        <AppearanceSelect showLabel />
      </section>
    </PageContainer>
  );
}

export function NotFoundPage() {
  return (
    <PageContainer
      title="Page not found"
      description="The address does not match an application page."
    >
      <Link
        className="inline-flex min-h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/85"
        to="/"
      >
        Return to Overview
      </Link>
    </PageContainer>
  );
}
