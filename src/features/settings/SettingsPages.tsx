import {
  ArrowLeft,
  ChevronRight,
  Building2,
  Files,
  Hash,
  HardDrive,
  Layers3,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { ReactNode } from 'react';

import { useAppearance } from '@/app/providers/appearance-context';
import type { LocalWorkspace } from '@/app/providers/ledger-context';
import type {
  Bootstrap,
  LedgerContext,
  Preferences,
} from '@/application/ledger';
import { workspaceCommand } from '@/application/workspace';
import { AppearanceSelect } from '@/components/layout/AppearanceSelect';
import { PageContainer } from '@/components/layout/PageContainer';
import { FormEditor } from '@/features/workspace/FormEditor';
import {
  businessFields,
  businessProfile,
  fieldValues,
  optional,
  preferenceFields,
  setupFields,
} from '@/features/workspace/fields';
import { WorkspaceGate } from '@/features/workspace/WorkspaceGate';
import { BusinessLogo } from './BusinessLogo';

const links = [
  {
    to: 'business',
    Icon: Building2,
    title: 'Business profile',
    text: 'Contact details, banking and logo',
  },
  {
    to: 'documents',
    Icon: Files,
    title: 'Document preferences',
    text: 'Currency, display locale and default terms',
  },
  {
    to: 'numbering',
    Icon: Hash,
    title: 'Numbering',
    text: 'Annual invoice and receipt sequences',
  },
  {
    to: 'services',
    Icon: Layers3,
    title: 'Services',
    text: 'Reusable descriptions and unit prices',
  },
  {
    to: 'storage',
    Icon: HardDrive,
    title: 'Local storage',
    text: 'Browser storage and persistence',
  },
];

function SettingsLinks() {
  return (
    <ul className="overflow-hidden rounded-lg border border-border bg-card divide-y divide-border">
      {links.map(({ to, Icon, title, text }) => (
        <li key={to}>
          <Link
            to={to}
            className="flex min-h-16 items-center gap-3 px-4 py-2.5 hover:bg-accent focus-visible:outline-offset-[-3px] sm:px-5"
          >
            <Icon
              className="size-5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{title}</span>
              <span className="block text-muted-foreground">{text}</span>
            </span>
            <ChevronRight
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Setup({
  workspace,
  onComplete,
}: {
  workspace: LocalWorkspace;
  onComplete(message: string): void;
}) {
  const { appearance } = useAppearance();
  const [initialZone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone ?? '',
  );
  return (
    <section className="sheet space-y-4" aria-labelledby="setup-heading">
      <div>
        <h2 id="setup-heading" className="text-lg font-semibold">
          Set up your business
        </h2>
        <p className="mt-1 leading-6 text-muted-foreground">
          Create a business in this browser. You can edit its profile and
          document defaults after setup.
        </p>
      </div>
      <FormEditor
        fields={setupFields}
        label="Create business"
        snapshot={{
          version: 'setup',
          values: { name: '', timezone: initialZone },
          prepare: (values) => {
            const input: Bootstrap = {
              operationId: crypto.randomUUID(),
              profile: businessProfile(values),
              appearance,
            };
            return () => workspace.ledger.bootstrap(input);
          },
        }}
        onSaved={(result) =>
          onComplete(
            result.created
              ? 'Business created.'
              : 'An existing business was found and opened.',
          )
        }
      />
    </section>
  );
}

function SettingsLanding({
  workspace,
  data,
}: {
  workspace: LocalWorkspace;
  data?: LedgerContext;
}) {
  const [inSetup, setInSetup] = useState(!data);
  const [notice, setNotice] = useState('');
  return (
    <>
      {inSetup && (
        <Setup
          workspace={workspace}
          onComplete={(message) => {
            setNotice(message);
            setInSetup(false);
          }}
        />
      )}
      {notice && (
        <p role="status" className="text-success">
          {notice}
        </p>
      )}
      {data && !inSetup && <SettingsLinks />}
      {!data && (
        <Link className="text-link inline-block" to="storage">
          View local storage information
        </Link>
      )}
    </>
  );
}

export function SettingsPage() {
  return (
    <PageContainer
      title="Settings"
      description="Manage your business and this workspace."
    >
      <div className="max-w-2xl space-y-5">
        <WorkspaceGate allowSetup>
          {(workspace, data) => (
            <SettingsLanding workspace={workspace} data={data} />
          )}
        </WorkspaceGate>
        <section
          className="sheet space-y-3"
          aria-labelledby="appearance-heading"
        >
          <h2 id="appearance-heading" className="text-base font-semibold">
            Interface
          </h2>
          <p className="leading-6 text-muted-foreground">
            System follows your device appearance. Document appearance is
            independent.
          </p>
          <AppearanceSelect showLabel />
        </section>
      </div>
    </PageContainer>
  );
}

export function SettingsDetail({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <PageContainer title={title} description={description}>
      <div className="max-w-3xl space-y-5">
        <Link
          to="/settings"
          className="text-link inline-flex min-h-10 items-center gap-2"
        >
          <ArrowLeft className="size-4" aria-hidden="true" /> Settings
        </Link>
        {children}
      </div>
    </PageContainer>
  );
}

export function BusinessSettingsPage() {
  return (
    <SettingsDetail
      title="Business profile"
      description="Manage the identity, contact details and banking information used on your documents."
    >
      <WorkspaceGate>
        {(workspace, data) =>
          data && (
            <div className="space-y-5">
              <section className="sheet">
                <FormEditor
                  fields={businessFields}
                  label="Save business profile"
                  saved="Business profile saved."
                  snapshot={{
                    version:
                      data.settings.generation + ':' + data.business.revision,
                    values: fieldValues(businessFields, data.business),
                    prepare: (values) => {
                      const input = {
                        ...workspaceCommand(data),
                        expectedRevision: data.business.revision,
                        value: businessProfile(values),
                      };
                      return () => workspace.ledger.updateBusiness(input);
                    },
                  }}
                />
              </section>
              <BusinessLogo workspace={workspace} data={data} />
            </div>
          )
        }
      </WorkspaceGate>
    </SettingsDetail>
  );
}

export function DocumentSettingsPage() {
  return (
    <SettingsDetail
      title="Document preferences"
      description="These defaults apply to eligible new or unreserved documents. Issued documents keep their saved values."
    >
      <WorkspaceGate>
        {(workspace, data) =>
          data && (
            <section className="sheet">
              <FormEditor
                fields={preferenceFields}
                label="Save document preferences"
                saved="Document preferences saved."
                snapshot={{
                  version:
                    data.settings.generation + ':' + data.settings.revision,
                  values: fieldValues(preferenceFields, data.settings),
                  prepare: (values) => {
                    const value: Preferences = {
                      currencyCode: values.currencyCode!,
                      locale: values.locale!.trim(),
                      termDays: Number(values.termDays),
                      appearance: data.settings.appearance,
                      notes: optional(values.notes),
                      termsLine: optional(values.termsLine),
                      footer: optional(values.footer),
                    };
                    const input = {
                      ...workspaceCommand(data),
                      expectedRevision: data.settings.revision,
                      value,
                    };
                    return () => workspace.ledger.updateSettings(input);
                  },
                }}
              />
            </section>
          )
        }
      </WorkspaceGate>
    </SettingsDetail>
  );
}
