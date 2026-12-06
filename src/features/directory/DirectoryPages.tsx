import { ArrowLeft, Plus } from 'lucide-react';
import { useCallback, useDeferredValue, useId, useRef, useState } from 'react';
import {
  Link,
  Outlet,
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router';

import type { LocalWorkspace } from '@/app/providers/ledger-context';
import type {
  CustomerView,
  DirectoryCursor,
  DirectoryQuery,
  LedgerContext,
  ServiceView,
} from '@/application/ledger';
import { ledgerMessage, workspaceCommand } from '@/application/workspace';
import { PageContainer } from '@/components/layout/PageContainer';
import { ConfirmAction } from '@/components/ui/ConfirmAction';
import { FormEditor } from '@/features/workspace/FormEditor';
import {
  customerFields,
  fieldValues,
  profile,
  serviceFields,
  serviceInput,
} from '@/features/workspace/fields';
import { useRead } from '@/features/workspace/useRead';
import { useRequest } from '@/features/workspace/useRequest';
import { WorkspaceGate } from '@/features/workspace/WorkspaceGate';

type Kind = 'customer' | 'service';
type RecordItem = CustomerView | ServiceView;
type Visibility = NonNullable<DirectoryQuery['visibility']>;
type Filter = { prefix: string; visibility: Visibility };
const catalogues = {
  customer: {
    title: 'Customers',
    base: '/customers',
    description: 'Manage customer profiles and contact details.',
  },
  service: {
    title: 'Services',
    base: '/settings/services',
    description: 'Manage reusable descriptions and exact unit prices.',
  },
};

export function DirectoryLayout({ kind }: { kind: Kind }) {
  const [filter, setFilter] = useState<Filter>({
    prefix: '',
    visibility: 'active',
  });
  return <Outlet context={{ kind, filter, setFilter }} />;
}

function useDirectory() {
  return useOutletContext<{
    kind: Kind;
    filter: Filter;
    setFilter(filter: Filter): void;
  }>();
}

function Price({ item }: { item: ServiceView }) {
  return (
    <span className="wrap-anywhere tabular-nums">
      {item.currencyCode} {item.unitRate}
    </span>
  );
}

function DirectoryResults({
  workspace,
  data,
  kind,
  filter,
}: {
  workspace: LocalWorkspace;
  data: LedgerContext;
  kind: Kind;
  filter: Filter;
}) {
  const [cursors, setCursors] = useState<DirectoryCursor[]>([]);
  const [attempt, setAttempt] = useState(0);
  const after = cursors.at(-1);
  const { id: businessId } = data.business;
  const { base, title } = catalogues[kind];
  const read = useCallback(() => {
    void attempt;
    const query: DirectoryQuery = {
      prefix: filter.prefix,
      visibility: filter.visibility,
      after,
    };
    const scope = { businessId };
    return kind === 'customer'
      ? workspace.ledger.listCustomers(scope, query)
      : workspace.ledger.listServices(scope, query);
  }, [
    businessId,
    after,
    attempt,
    filter.prefix,
    filter.visibility,
    kind,
    workspace,
  ]);
  const { state } = useRead(read);
  if (state.kind === 'loading')
    return (
      <p role="status" className="text-muted-foreground">
        Loading {title.toLowerCase()}…
      </p>
    );
  if (state.kind === 'error')
    return (
      <div className="sheet space-y-3">
        <p role="alert">{ledgerMessage(state.error)}</p>
        <button
          className="button button-secondary"
          onClick={() => setAttempt((value) => value + 1)}
        >
          Retry search
        </button>
      </div>
    );
  const { items, next } = state.value;
  return (
    <>
      {items.length > 0 ? (
        <div className="min-w-0 rounded-lg border border-border bg-card">
          <table className="w-full table-fixed text-left">
            <caption className="sr-only">
              {filter.visibility === 'active' ? 'Active' : 'Archived'}{' '}
              {title.toLowerCase()}
            </caption>
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="px-3 py-3 font-medium sm:px-5" scope="col">
                  {kind === 'customer' ? 'Customer' : 'Service'}
                </th>
                <th
                  className={`hidden w-[34%] px-3 py-3 font-medium sm:table-cell ${kind === 'service' ? 'text-right' : ''}`}
                  scope="col"
                >
                  {kind === 'customer' ? 'Contact' : 'Unit price'}
                </th>
                <th
                  className="w-20 px-2 py-3 text-center font-medium sm:w-24"
                  scope="col"
                >
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((item) => (
                <tr key={item.id}>
                  <th
                    scope="row"
                    className="px-3 py-3 font-normal wrap-anywhere sm:px-5"
                  >
                    <Link
                      className="text-link font-semibold"
                      to={base + '/' + item.id}
                    >
                      {item.name}
                    </Link>
                    <div className="mt-0.5 text-muted-foreground sm:hidden">
                      <DirectorySummary item={item} />
                    </div>
                  </th>
                  <td
                    className={`hidden px-3 py-3 text-muted-foreground wrap-anywhere sm:table-cell ${kind === 'service' ? 'text-right' : ''}`}
                  >
                    <DirectorySummary item={item} />
                  </td>
                  <td className="px-2 text-center">
                    <Link
                      className="text-link inline-flex min-h-10 items-center px-1"
                      to={
                        base + '/' + item.id + (item.archivedAt ? '' : '/edit')
                      }
                      aria-label={
                        (item.archivedAt ? 'View ' : 'Edit ') + item.name
                      }
                    >
                      {item.archivedAt ? 'View' : 'Edit'}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="sheet space-y-2" role="status">
          <p className="font-semibold">
            {filter.prefix
              ? 'No names match this search.'
              : 'No ' + filter.visibility + ' ' + title.toLowerCase() + ' yet.'}
          </p>
          <p className="text-muted-foreground">
            {filter.prefix
              ? 'Try a different beginning of the name.'
              : filter.visibility === 'active'
                ? 'Use Add ' + kind + ' to create one.'
                : 'Archived records will appear here.'}
          </p>
        </div>
      )}
      {(after || next) && (
        <nav
          className="flex flex-wrap items-center gap-2"
          aria-label={title + ' pages'}
        >
          <button
            className="button button-secondary"
            disabled={!after}
            onClick={() => setCursors((current) => current.slice(0, -1))}
          >
            Previous
          </button>
          <p role="status" className="px-2">
            Page {cursors.length + 1}
          </p>
          <button
            className="button button-secondary"
            disabled={!next}
            onClick={() => {
              if (next) setCursors((current) => [...current, next]);
            }}
          >
            Next
          </button>
        </nav>
      )}
    </>
  );
}

function DirectorySummary({ item }: { item: RecordItem }) {
  if ('unitRate' in item) return <Price item={item} />;
  return (
    <>
      {item.email && <span className="block">{item.email}</span>}
      {item.phone && <span className="block">{item.phone}</span>}
    </>
  );
}

function DirectoryFilters({
  workspace,
  data,
}: {
  workspace: LocalWorkspace;
  data: LedgerContext;
}) {
  const { kind, filter, setFilter } = useDirectory();
  const prefix = useDeferredValue(filter.prefix.trim());
  const id = useId();
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-48">
          <label htmlFor={id + '-search'} className="field-label">
            Search {catalogues[kind].title.toLowerCase()}
          </label>
          <input
            id={id + '-search'}
            type="search"
            className="control"
            placeholder="Start of name"
            value={filter.prefix}
            maxLength={65536}
            onChange={(event) =>
              setFilter({ ...filter, prefix: event.target.value })
            }
          />
        </div>
        <div className="w-36">
          <label htmlFor={id + '-status'} className="field-label">
            Status
          </label>
          <select
            id={id + '-status'}
            className="control"
            value={filter.visibility}
            onChange={(event) =>
              setFilter({
                ...filter,
                visibility:
                  event.target.value === 'archived' ? 'archived' : 'active',
              })
            }
          >
            <option value="active">Active</option>
            <option value="archived">Archived</option>
          </select>
        </div>
      </div>
      <DirectoryResults
        key={JSON.stringify([
          data.settings.generation,
          data.settings.ledgerRevision,
          prefix,
          filter.visibility,
        ])}
        workspace={workspace}
        data={data}
        kind={kind}
        filter={{ prefix, visibility: filter.visibility }}
      />
    </>
  );
}

export function DirectoryListPage() {
  const { kind } = useDirectory();
  const { title, description } = catalogues[kind];
  return (
    <PageContainer title={title} description={description}>
      <div className="max-w-4xl space-y-4">
        {kind === 'service' && (
          <div>
            <Link
              to="/settings"
              className="text-link inline-flex min-h-10 items-center gap-2"
            >
              <ArrowLeft className="size-4" aria-hidden="true" /> Settings
            </Link>
          </div>
        )}
        <WorkspaceGate>
          {(workspace, data) =>
            data && (
              <>
                <Link to="new" className="button">
                  <Plus className="size-4" aria-hidden="true" /> Add {kind}
                </Link>
                <DirectoryFilters workspace={workspace} data={data} />
              </>
            )
          }
        </WorkspaceGate>
      </div>
    </PageContainer>
  );
}

function RecordDetails({
  item,
  workspace,
  data,
  kind,
}: {
  item: RecordItem;
  workspace: LocalWorkspace;
  data: LedgerContext;
  kind: Kind;
}) {
  const request = useRequest();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [notice, setNotice] = useState('');
  const { state } = useLocation();
  const { base } = catalogues[kind];
  return (
    <section className="sheet space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-xl font-semibold wrap-anywhere"
          >
            {item.name}
          </h2>
          <p
            className={
              item.archivedAt ? 'text-warning' : 'text-muted-foreground'
            }
          >
            {item.archivedAt ? 'Archived' : 'Active'}
          </p>
        </div>
        {!item.archivedAt && (
          <Link
            to={base + '/' + item.id + '/edit'}
            className="button button-secondary"
          >
            Edit {kind}
          </Link>
        )}
      </div>
      {kind === 'customer' && (
        <Link
          className="button button-secondary"
          to={base + '/' + item.id + '/billing'}
        >
          Billing and balances
        </Link>
      )}
      {'unitRate' in item ? (
        <dl className="space-y-3">
          <div>
            <dt className="font-medium">Description</dt>
            <dd className="text-muted-foreground wrap-anywhere whitespace-pre-wrap">
              {item.description}
            </dd>
          </div>
          <div>
            <dt className="font-medium">Unit price</dt>
            <dd>
              <Price item={item} />
            </dd>
          </div>
        </dl>
      ) : (
        <dl className="grid gap-4 wrap-anywhere sm:grid-cols-2">
          <div>
            <dt className="font-medium">Email</dt>
            <dd className="text-muted-foreground">
              {item.email ?? 'None provided'}
            </dd>
          </div>
          <div>
            <dt className="font-medium">Phone</dt>
            <dd className="text-muted-foreground">
              {item.phone ?? 'None provided'}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="font-medium">Address</dt>
            <dd className="text-muted-foreground whitespace-pre-wrap">
              {item.address ?? 'None provided'}
            </dd>
          </div>
        </dl>
      )}
      {!item.archivedAt && (
        <ConfirmAction
          label={'Archive ' + kind}
          title={'Archive this ' + kind + '?'}
          disabled={request.pending || Boolean(request.retry)}
          confirm={() => {
            const input = {
              ...workspaceCommand(data),
              id: item.id,
              expectedRevision: item.revision,
            };
            request.submit(async () => {
              if (kind === 'customer')
                await workspace.ledger.archiveCustomer(input);
              else await workspace.ledger.archiveService(input);
              return () => {
                setNotice(
                  kind === 'customer'
                    ? 'Customer archived.'
                    : 'Service archived.',
                );
                headingRef.current?.focus();
              };
            });
          }}
        >
          History is preserved.{' '}
          {kind === 'customer'
            ? 'This customer cannot be selected for new obligations.'
            : 'This service cannot be added as a new reference.'}
        </ConfirmAction>
      )}
      {request.retry && (
        <button className="button button-secondary" onClick={request.retry}>
          Retry same request
        </button>
      )}
      {request.error && (
        <p role="alert" className="text-destructive">
          {request.error}
        </p>
      )}
      {(notice || state?.saved === kind) && (
        <p role="status" className="text-success">
          {notice ||
            (kind === 'customer' ? 'Customer saved.' : 'Service saved.')}
        </p>
      )}
    </section>
  );
}

function DirectoryEditor({
  kind,
  workspace,
  data,
  item,
}: {
  kind: Kind;
  workspace: LocalWorkspace;
  data: LedgerContext;
  item?: RecordItem;
}) {
  const navigate = useNavigate();
  const fields = kind === 'customer' ? customerFields : serviceFields;
  const [defaultCurrency] = useState(data.settings.currencyCode);
  return (
    <section className="sheet space-y-3">
      {item?.archivedAt && (
        <p role="status" className="text-warning">
          This record is archived. You can review its saved details.
        </p>
      )}
      <FormEditor
        readOnly={Boolean(item?.archivedAt)}
        fields={fields}
        label={item ? 'Save ' + kind : 'Create ' + kind}
        snapshot={{
          version: data.settings.generation + ':' + (item?.revision ?? 'new'),
          values: fieldValues(
            fields,
            item ?? { currencyCode: defaultCurrency },
          ),
          prepare: (values) => {
            const ref = item && {
              id: item.id,
              expectedRevision: item.revision,
            };
            const command = workspaceCommand(data);
            if (kind === 'customer') {
              const input = { ...command, record: ref, value: profile(values) };
              return () => workspace.ledger.saveCustomer(input);
            }
            const input = {
              ...command,
              record: ref,
              value: serviceInput(values),
            };
            return () => workspace.ledger.saveService(input);
          },
        }}
        onSaved={(result) =>
          void navigate(catalogues[kind].base + '/' + result.id, {
            replace: true,
            state: { saved: kind },
          })
        }
      />
    </section>
  );
}

function ExistingRecord({
  kind,
  workspace,
  data,
  id,
  edit,
}: {
  kind: Kind;
  workspace: LocalWorkspace;
  data: LedgerContext;
  id: string;
  edit: boolean;
}) {
  const { id: businessId } = data.business;
  const { ledgerRevision } = data.settings;
  const [attempt, setAttempt] = useState(0);
  const read = useCallback(() => {
    void ledgerRevision;
    void attempt;
    const scope = { businessId };
    return kind === 'customer'
      ? workspace.ledger.customer(scope, id)
      : workspace.ledger.service(scope, id);
  }, [kind, workspace, businessId, id, ledgerRevision, attempt]);
  const { state, previous } = useRead(read);
  const item = state.kind === 'ready' ? state.value : previous;
  return (
    <>
      {state.kind === 'loading' && !item && (
        <p role="status">Loading {kind}…</p>
      )}
      {state.kind === 'error' && (
        <div className="sheet space-y-2">
          <p role="alert">{ledgerMessage(state.error)}</p>
          <button
            className="button button-secondary"
            onClick={() => setAttempt((current) => current + 1)}
          >
            Retry opening {kind}
          </button>
        </div>
      )}
      {item &&
        (edit ? (
          <DirectoryEditor
            kind={kind}
            workspace={workspace}
            data={data}
            item={item}
          />
        ) : (
          <RecordDetails
            kind={kind}
            workspace={workspace}
            data={data}
            item={item}
          />
        ))}
    </>
  );
}

export function DirectoryRecordPage({
  mode,
}: {
  mode: 'new' | 'view' | 'edit';
}) {
  const { kind } = useDirectory();
  const { id } = useParams();
  const { base, title: listTitle } = catalogues[kind];
  const capital = kind === 'customer' ? 'Customer' : 'Service';
  const title =
    mode === 'new'
      ? 'Add ' + kind
      : mode === 'edit'
        ? 'Edit ' + kind
        : capital + ' details';
  return (
    <PageContainer title={title}>
      <div className="max-w-3xl space-y-4">
        <Link
          to={base}
          className="text-link inline-flex min-h-10 items-center gap-2"
        >
          <ArrowLeft className="size-4" aria-hidden="true" /> {listTitle}
        </Link>
        <WorkspaceGate>
          {(workspace, data) =>
            data &&
            (mode === 'new' ? (
              <DirectoryEditor
                key={kind}
                kind={kind}
                workspace={workspace}
                data={data}
              />
            ) : (
              id && (
                <ExistingRecord
                  key={data.settings.generation + ':' + id + ':' + mode}
                  kind={kind}
                  workspace={workspace}
                  data={data}
                  id={id}
                  edit={mode === 'edit'}
                />
              )
            ))
          }
        </WorkspaceGate>
      </div>
    </PageContainer>
  );
}
