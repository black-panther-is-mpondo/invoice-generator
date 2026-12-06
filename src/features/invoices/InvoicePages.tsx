import {
  createContext,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { Link, Outlet, useParams } from 'react-router';
import { Plus } from 'lucide-react';
import type {
  InvoiceCursor,
  InvoiceListItem,
  InvoiceQuery,
  LedgerContext,
} from '@/application/ledger';
import { ledgerMessage } from '@/application/workspace';
import { invoiceMoney } from '@/application/invoice-editor';
import type {
  InvoiceWorkspace,
  LocalWorkspace,
} from '@/app/providers/ledger-context';
import { useWorkspace } from '@/app/providers/ledger-context';
import { WorkspaceGate } from '@/features/workspace/WorkspaceGate';
import { useRead } from '@/features/workspace/useRead';
import { currencyField } from '@/features/workspace/fields';

const labels = {
  draft: 'Draft',
  pending_pdf: 'Pending PDF',
  issued: 'Issued',
  cancelled: 'Cancelled',
  void: 'Void',
  open: 'Open',
  overdue: 'Overdue',
  paid: 'Paid',
  zero: 'No amount due',
  period_cancelled: 'Period cancelled',
} as const;

const InvoiceFiltersContext = createContext<{
  query: InvoiceQuery;
  update(query: InvoiceQuery): void;
} | null>(null);

export function InvoiceLayout() {
  const [query, setQuery] = useState<InvoiceQuery>({});
  return (
    <InvoiceFiltersContext value={{ query, update: setQuery }}>
      <Outlet />
    </InvoiceFiltersContext>
  );
}

export function InvoicePage({
  title,
  children,
  back,
  action,
}: {
  title: string;
  children: ReactNode;
  back?: { label: string; to: string };
  action?: ReactNode;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="mx-auto min-w-0 max-w-[90rem] px-4 py-6 sm:px-8 sm:py-9">
      {back && (
        <Link
          className="text-link mb-4 inline-block text-sm text-muted-foreground"
          to={back.to}
        >
          {back.label}
        </Link>
      )}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 sm:mb-7">
        <h1
          className="text-2xl font-semibold tracking-tight sm:text-3xl"
          ref={headingRef}
          tabIndex={-1}
        >
          {title}
        </h1>
        {action}
      </div>
      {children}
    </div>
  );
}

export function InvoiceAccess({
  children,
}: {
  children(
    ledger: InvoiceWorkspace,
    workspace: LocalWorkspace,
    data: LedgerContext,
  ): ReactNode;
}) {
  return (
    <WorkspaceGate>
      {(workspace, data) =>
        data && (
          <LoadInvoices workspace={workspace} data={data}>
            {children}
          </LoadInvoices>
        )
      }
    </WorkspaceGate>
  );
}

function LoadInvoices({
  workspace,
  data,
  children,
}: {
  workspace: LocalWorkspace;
  data: LedgerContext;
  children(
    ledger: InvoiceWorkspace,
    workspace: LocalWorkspace,
    data: LedgerContext,
  ): ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const read = useCallback(() => {
    void attempt;
    return workspace.invoices();
  }, [workspace, attempt]);
  const { state } = useRead(read);
  if (state.kind === 'loading') return <p role="status">Loading invoices…</p>;
  if (state.kind === 'error')
    return (
      <InvoiceReadError
        error={state.error}
        retry={() => setAttempt(attempt + 1)}
      />
    );
  return children(state.value, workspace, data);
}

export function InvoiceReadError({
  error,
  retry,
}: {
  error: unknown;
  retry(): void;
}) {
  return (
    <div className="sheet space-y-3">
      <p role="alert">{ledgerMessage(error)}</p>
      <button className="button button-secondary" onClick={retry}>
        Retry loading
      </button>
    </div>
  );
}

export function InvoiceStatus({ invoice }: { invoice: InvoiceListItem }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="rounded border border-border bg-muted px-2 py-0.5 text-xs font-medium">
        {labels[invoice.state]}
      </span>
      {invoice.settlement && (
        <span className="text-xs text-muted-foreground">
          {labels[invoice.settlement]}
        </span>
      )}
    </span>
  );
}

export function InvoiceListPage() {
  const { status } = useWorkspace();
  const { planId, customerId } = useParams();
  return (
    <InvoicePage
      title={
        customerId ? 'Customer invoices' : planId ? 'Plan invoices' : 'Invoices'
      }
      back={
        planId
          ? { label: 'Back to plan', to: '/recurring/' + planId }
          : customerId
            ? {
                label: 'Back to customer billing',
                to: '/customers/' + customerId + '/billing',
              }
            : undefined
      }
      action={
        !planId &&
        !customerId &&
        status.kind === 'open' &&
        status.data && (
          <div className="flex flex-wrap gap-2">
            <Link className="button button-secondary" to="/invoices/projects">
              Projects
            </Link>
            <Link className="button" to="/invoices/new">
              <Plus className="size-4" aria-hidden="true" />
              New invoice
            </Link>
          </div>
        )
      }
    >
      <InvoiceAccess>
        {(ledger, _, data) => (
          <InvoiceList
            key={planId ?? customerId ?? 'all'}
            ledger={ledger}
            data={data}
            planId={planId}
            customerId={customerId}
          />
        )}
      </InvoiceAccess>
    </InvoicePage>
  );
}

function InvoiceList({
  ledger,
  data,
  planId,
  customerId,
}: {
  ledger: InvoiceWorkspace;
  data: LedgerContext;
  planId?: string;
  customerId?: string;
}) {
  const { query, update } = use(InvoiceFiltersContext)!;
  const revision = data.settings.ledgerRevision;
  const generation = data.settings.generation;
  const [pagination, setPagination] = useState<{
    revision: number;
    generation: string;
    query: InvoiceQuery;
    cursors: InvoiceCursor[];
  }>();
  const cursors =
    pagination?.query === query &&
    pagination.revision === revision &&
    pagination.generation === generation
      ? pagination.cursors
      : undefined;
  const [attempt, setAttempt] = useState(0);
  const businessId = data.business.id;
  const read = useCallback(() => {
    void revision;
    void generation;
    void attempt;
    return ledger.listInvoices(
      { businessId },
      { ...query, planId, customerId, after: cursors?.at(-1) },
    );
  }, [
    ledger,
    businessId,
    query,
    cursors,
    revision,
    generation,
    attempt,
    planId,
    customerId,
  ]);
  const { state } = useRead(read);
  const filtered = Boolean(
    query.prefix ||
    query.state ||
    query.currencyCode ||
    query.from ||
    query.through,
  );
  const page = (next: InvoiceCursor[]) =>
    setPagination({ revision, generation, query, cursors: next });
  return (
    <div className="space-y-4">
      <form
        className="invoice-filters"
        key={JSON.stringify(query)}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const value = (name: string) =>
            String(form.get(name) ?? '') || undefined;
          const from = value('from');
          const through = value('through');
          update({
            prefix: value('prefix')?.trim(),
            state: value('state') as InvoiceQuery['state'],
            currencyCode: value('currencyCode'),
            from,
            through,
            order: value('order') === 'oldest' ? 'oldest' : 'newest',
          });
        }}
      >
        <label className="min-w-0 sm:col-span-2">
          <span className="field-label">Search invoices</span>
          <input
            className="control"
            name="prefix"
            placeholder="Customer or invoice number"
            defaultValue={query.prefix}
            maxLength={65536}
          />
        </label>
        <label className="min-w-0">
          <span className="field-label">Status</span>
          <select
            className="control"
            name="state"
            defaultValue={query.state ?? ''}
          >
            <option value="">All statuses</option>
            {Object.entries(labels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0">
          <span className="field-label">Currency</span>
          <select
            className="control"
            name="currencyCode"
            defaultValue={query.currencyCode ?? ''}
          >
            <option value="">All currencies</option>
            {currencyField.options?.map(({ value }) => (
              <option key={value}>{value}</option>
            ))}
            {query.currencyCode &&
              !currencyField.options?.some(
                ({ value }) => value === query.currencyCode,
              ) && <option>{query.currencyCode}</option>}
          </select>
        </label>
        <label className="min-w-0">
          <span className="field-label">Issue date from</span>
          <input
            type="date"
            className="control"
            name="from"
            defaultValue={query.from}
            min="0001-01-01"
            max="9999-12-31"
          />
        </label>
        <label className="min-w-0">
          <span className="field-label">Issue date to</span>
          <input
            type="date"
            className="control"
            name="through"
            defaultValue={query.through}
            min="0001-01-01"
            max="9999-12-31"
          />
        </label>
        <label className="min-w-0">
          <span className="field-label">Sort by issue date</span>
          <select
            className="control"
            name="order"
            defaultValue={query.order ?? 'newest'}
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </label>
        <div className="flex flex-wrap items-end gap-2">
          <button className="button button-secondary">Apply filters</button>
          <button
            type="button"
            className="button button-secondary"
            onClick={(event) => {
              event.currentTarget.form?.reset();
              update({});
            }}
          >
            Clear filters
          </button>
        </div>
      </form>
      {state.kind === 'loading' && <p role="status">Loading invoice list…</p>}
      {state.kind === 'error' && (
        <InvoiceReadError
          error={state.error}
          retry={() => setAttempt(attempt + 1)}
        />
      )}
      {state.kind === 'ready' && !state.value.items.length && (
        <div className="sheet">
          <p>
            {filtered
              ? 'No invoices match these filters.'
              : 'No invoices yet. Create an invoice to save your first draft.'}
          </p>
        </div>
      )}
      {state.kind === 'ready' && state.value.items.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <table className="invoice-list-table">
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">Dates</th>
                <th scope="col">Status</th>
                <th scope="col">Total</th>
              </tr>
            </thead>
            <tbody>
              {state.value.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <Link
                      to={`/invoices/${item.id}`}
                      className="text-link font-medium"
                    >
                      {item.customerName}
                    </Link>
                    {item.identifier && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        {item.identifier}
                      </div>
                    )}
                    {item.origin !== 'standard' && item.origin !== 'ad_hoc' && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        {item.origin === 'recurring'
                          ? 'Recurring period'
                          : item.origin === 'deposit'
                            ? 'Project deposit'
                            : 'Project final balance'}
                      </div>
                    )}
                    <div className="mt-1 text-xs text-muted-foreground sm:hidden">
                      Issue date {item.issueDate}
                      {item.dueDate && <> · Due {item.dueDate}</>}
                    </div>
                    <div className="mt-1 sm:hidden">
                      <InvoiceStatus invoice={item} />
                    </div>
                  </td>
                  <td>
                    <span>{item.issueDate}</span>
                    {item.dueDate && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        Due {item.dueDate}
                      </div>
                    )}
                  </td>
                  <td>
                    <InvoiceStatus invoice={item} />
                  </td>
                  <td>
                    {invoiceMoney(
                      item.total,
                      item.currency,
                      data.settings.locale,
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!!(cursors?.length || (state.kind === 'ready' && state.value.next)) && (
        <div
          className="flex flex-wrap items-center gap-3"
          aria-label="Invoice pages"
        >
          <button
            className="button button-secondary"
            disabled={!cursors?.length}
            onClick={() => page(cursors?.slice(0, -1) ?? [])}
          >
            Previous
          </button>
          <span role="status">Page {(cursors?.length ?? 0) + 1}</span>
          <button
            className="button button-secondary"
            disabled={state.kind !== 'ready' || !state.value.next}
            onClick={() => {
              if (state.kind === 'ready' && state.value.next)
                page([...(cursors ?? []), state.value.next]);
            }}
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
