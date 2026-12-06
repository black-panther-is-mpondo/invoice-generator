import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import type { LedgerContext } from '@/application/ledger';
import type {
  FinancialReport,
  ObligationReportRow,
  ReportCursor,
  ReportPage,
  ReportQuery,
  ReportingLedger,
} from '@/application/reporting';
import type { LocalWorkspace } from '@/app/providers/ledger-context';
import { invoiceMoney } from '@/application/invoice-editor';
import { addDays } from '@/domain/civil-date';
import {
  InvoicePage,
  InvoiceReadError,
} from '@/features/invoices/InvoicePages';
import { WorkspaceGate } from '@/features/workspace/WorkspaceGate';
import { currencyField } from '@/features/workspace/fields';
import { useRead } from '@/features/workspace/useRead';

export default function OverviewPage() {
  const { customerId } = useParams();
  return (
    <InvoicePage
      title={customerId ? 'Customer billing' : 'Overview'}
      back={
        customerId
          ? { label: 'Back to customer', to: '/customers/' + customerId }
          : undefined
      }
    >
      <WorkspaceGate>
        {(workspace, data) =>
          data && (
            <Access
              key={data.settings.generation + ':' + (customerId ?? 'all')}
              workspace={workspace}
              data={data}
              customerId={customerId}
            />
          )
        }
      </WorkspaceGate>
    </InvoicePage>
  );
}

function Access({
  workspace,
  data,
  customerId,
}: {
  workspace: LocalWorkspace;
  data: LedgerContext;
  customerId?: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const read = useCallback(() => {
    void attempt;
    return workspace.reporting();
  }, [workspace, attempt]);
  const { state } = useRead(read);
  if (state.kind === 'error')
    return (
      <InvoiceReadError
        error={state.error}
        retry={() => setAttempt((n) => n + 1)}
      />
    );
  if (state.kind === 'loading') return <p role="status">Loading reporting…</p>;
  return <Report ledger={state.value} data={data} customerId={customerId} />;
}

type Pages = {
  version: string;
  overdue: ReportCursor[];
  upcoming: ReportCursor[];
};
function Report({
  ledger,
  data,
  customerId,
}: {
  ledger: ReportingLedger;
  data: LedgerContext;
  customerId?: string;
}) {
  const [filters, setFilters] = useState<ReportQuery>({});
  const [pagination, setPagination] = useState<Pages>({
    version: '',
    overdue: [],
    upcoming: [],
  });
  const [attempt, setAttempt] = useState(0);
  const version = data.settings.generation + ':' + data.settings.ledgerRevision;
  const pages = pagination.version === version ? pagination : undefined;
  const read = useCallback(() => {
    void version;
    void attempt;
    return ledger.report(
      { businessId: data.business.id },
      {
        ...filters,
        customerId,
        overdueAfter: pages?.overdue.at(-1),
        upcomingAfter: pages?.upcoming.at(-1),
      },
    );
  }, [ledger, data.business.id, version, attempt, filters, customerId, pages]);
  const { state, previous } = useRead(read);
  const report = state.kind === 'ready' ? state.value : previous;
  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? '') || undefined;
    setFilters({
      from: value('from'),
      through: value('through'),
      currencyCode: value('currency'),
    });
    setPagination({ version, overdue: [], upcoming: [] });
  }
  function page(kind: 'overdue' | 'upcoming', next: ReportCursor | undefined) {
    const current = pages ?? { version, overdue: [], upcoming: [] };
    setPagination({
      ...current,
      [kind]: next ? [...current[kind], next] : current[kind].slice(0, -1),
    });
  }
  const fresh =
    state.kind === 'ready' &&
    report?.ledgerRevision === data.settings.ledgerRevision;
  return (
    <div className="space-y-5">
      {customerId && report?.customerName && (
        <div className="sheet space-y-3">
          <h2 className="text-xl font-semibold [overflow-wrap:anywhere]">
            {report.customerName}
          </h2>
          <div className="flex flex-wrap gap-2">
            <Link
              className="button button-secondary"
              to={'/invoices/customer/' + customerId}
            >
              Invoices
            </Link>
            <Link
              className="button button-secondary"
              to={'/receipts/customer/' + customerId}
            >
              Payments and receipts
            </Link>
            <Link
              className="button button-secondary"
              to={'/recurring/customer/' + customerId}
            >
              Recurring plans
            </Link>
          </div>
        </div>
      )}
      <form
        className="sheet grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        key={JSON.stringify([report?.from, report?.through, filters])}
        onSubmit={filter}
      >
        <label className="min-w-0">
          <span className="field-label">From</span>
          <input
            name="from"
            className="control"
            type="date"
            defaultValue={filters.from ?? report?.from}
            required
          />
        </label>
        <label className="min-w-0">
          <span className="field-label">Through</span>
          <input
            name="through"
            className="control"
            type="date"
            defaultValue={filters.through ?? report?.through}
            required
          />
        </label>
        <label className="min-w-0">
          <span className="field-label">Currency</span>
          <select
            name="currency"
            className="control"
            defaultValue={filters.currencyCode ?? ''}
          >
            <option value="">All currencies</option>
            {currencyField.options?.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap items-end gap-2">
          <button className="button" type="submit">
            Apply filters
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              setFilters({});
              setPagination({ version, overdue: [], upcoming: [] });
              setAttempt((n) => n + 1);
            }}
          >
            Reset
          </button>
        </div>
      </form>
      {state.kind === 'loading' && <p role="status">Calculating report…</p>}
      {state.kind === 'error' && (
        <InvoiceReadError
          error={state.error}
          retry={() => setAttempt((n) => n + 1)}
        />
      )}
      {report && (
        <div className="space-y-5">
          {!fresh && (
            <p role="status" className="text-muted-foreground">
              Showing the previous report until the current query succeeds.
            </p>
          )}
          <Summary report={report} locale={data.settings.locale} />
          {report.projectedCurrentCount > 0 && (
            <p role="alert">
              Some current periods have not been materialised. This report
              includes their read-only schedule projections.{' '}
              <Link className="text-link" to="/recurring">
                Reconcile billing periods
              </Link>{' '}
              before editing or cancelling obligations.
            </p>
          )}
          <Obligations
            title="Overdue obligations"
            page={report.overdue}
            locale={data.settings.locale}
            disabled={!fresh}
            previous={Boolean(pages?.overdue.length)}
            onPrevious={() => page('overdue', undefined)}
            onNext={() => page('overdue', report.overdue.next)}
            empty="No overdue obligations at the selected balance date."
          />
          <Obligations
            title="Upcoming recurring billing"
            page={report.upcoming}
            locale={data.settings.locale}
            disabled={!fresh}
            previous={Boolean(pages?.upcoming.length)}
            onPrevious={() => page('upcoming', undefined)}
            onNext={() => page('upcoming', report.upcoming.next)}
            empty="No upcoming starts or unpaid due dates in the selected range."
          />
          <section className="sheet space-y-3">
            <h2 className="font-semibold">Recent financial activity</h2>
            <p className="text-sm text-muted-foreground">
              Up to 20 committed events in the selected range, shown in business
              time.
            </p>
            {report.activity.length ? (
              <div className="divide-y divide-border">
                {report.activity.map((event) => (
                  <div
                    className="flex flex-wrap items-start justify-between gap-2 py-3"
                    key={event.id}
                  >
                    <div className="min-w-0">
                      <Link
                        className="text-link font-medium"
                        to={
                          (event.target.kind === 'invoice'
                            ? '/invoices/'
                            : event.target.kind === 'payment'
                              ? '/receipts/'
                              : '/recurring/') + event.target.id
                        }
                      >
                        {event.label}
                      </Link>
                      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                        {event.customerName} ·{' '}
                        {new Intl.DateTimeFormat(data.settings.locale, {
                          timeZone: data.business.timezone,
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        }).format(new Date(event.timestamp))}
                      </p>
                    </div>
                    {event.amount !== undefined && (
                      <p className="tabular-nums [overflow-wrap:anywhere]">
                        {invoiceMoney(
                          event.amount,
                          event.currency,
                          data.settings.locale,
                        )}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p>No matching financial activity.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Summary({
  report,
  locale,
}: {
  report: FinancialReport;
  locale: string;
}) {
  return (
    <section className="space-y-3">
      <h2 className="font-semibold">Financial summary</h2>
      <p className="text-sm text-muted-foreground">
        Invoiced and net payments: {report.from} to {report.through}.
        Outstanding and overdue: as of {report.balanceDate}, including earlier
        obligations. Advance payments may precede billing; receipts are not a
        second payment.
      </p>
      {report.currencies.map((group) => {
        const { code, scale } = group.currency;
        const label = report.currencies.some(
          (other) => other !== group && other.currency.code === code,
        )
          ? `${code} (${scale} decimal places)`
          : code;
        return (
          <section
            className="sheet space-y-3"
            key={`${code}:${scale}`}
            aria-label={label + ' totals'}
          >
            <h3 className="font-semibold">{label}</h3>
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {(
                [
                  { key: 'invoiced', label: 'Total invoiced' },
                  { key: 'netPayments', label: 'Net payments received' },
                  { key: 'outstanding', label: 'Outstanding' },
                  { key: 'overdue', label: 'Overdue' },
                ] as const
              ).map((metric) => (
                <div
                  key={metric.key}
                  className="min-w-0 rounded-md border border-border p-3"
                >
                  <dt className="text-sm text-muted-foreground">
                    {metric.label}
                  </dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums [overflow-wrap:anywhere]">
                    {invoiceMoney(group[metric.key], group.currency, locale)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        );
      })}
      <p className="text-sm text-muted-foreground">
        Currencies are reported separately; no exchange-rate conversion is
        applied.
      </p>
    </section>
  );
}

function Obligations({
  title,
  page,
  locale,
  disabled,
  previous,
  onPrevious,
  onNext,
  empty,
}: {
  title: string;
  page: ReportPage;
  locale: string;
  disabled: boolean;
  previous: boolean;
  onPrevious(): void;
  onNext(): void;
  empty: string;
}) {
  function link(item: ObligationReportRow) {
    return item.kind === 'invoice'
      ? '/invoices/' + item.invoiceId
      : '/recurring/' + item.planId;
  }
  return (
    <section className="sheet space-y-3">
      <div className="flex flex-wrap justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">
          {page.count}{' '}
          {page.count === 1 ? 'period or invoice' : 'periods or invoices'}
        </p>
      </div>
      {page.items.length ? (
        <div className="divide-y divide-border">
          {page.items.map((item) => (
            <div
              className="flex flex-wrap items-start justify-between gap-3 py-3"
              key={item.key}
            >
              <div className="min-w-0">
                <Link
                  className="text-link font-medium [overflow-wrap:anywhere]"
                  to={link(item)}
                >
                  {item.description}
                </Link>
                <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  {item.customerName}
                  {item.start && item.endExclusive
                    ? ' · ' +
                      item.start +
                      ' – ' +
                      addDays(item.endExclusive, -1)
                    : ''}
                </p>
                <p className="text-sm text-muted-foreground">
                  Due {item.dueDate} ·{' '}
                  {item.state === 'prepaid' ? 'Already paid' : item.state}
                  {item.projected ? ' · Projected' : ''}
                </p>
              </div>
              <p className="font-medium tabular-nums [overflow-wrap:anywhere]">
                {invoiceMoney(item.amount, item.currency, locale)}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <p>{page.count ? 'No more matching records.' : empty}</p>
      )}
      <div className="flex gap-2">
        {previous && (
          <button
            className="button button-secondary"
            disabled={disabled}
            onClick={onPrevious}
          >
            Previous
          </button>
        )}
        {page.next && (
          <button
            className="button button-secondary"
            disabled={disabled}
            onClick={onNext}
          >
            Next
          </button>
        )}
      </div>
    </section>
  );
}
