import { useCallback, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  Link,
  useBlocker,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router';
import type {
  LocalWorkspace,
  PaymentWorkspace,
} from '@/app/providers/ledger-context';
import type {
  ConfirmPayment,
  CustomerView,
  DirectoryCursor,
  InvoiceDetail,
  LedgerContext,
  PaymentView,
} from '@/application/ledger';
import { LedgerError } from '@/application/ledger';
import type {
  PaymentCursor,
  PaymentDetail,
  PaymentQuery,
  ReceiptResult,
} from '@/application/payment-workspace';
import { duplicateInput } from '@/application/payment-workspace';
import type { PeriodPaymentReview } from '@/application/recurring-workspace';
import { ledgerMessage, workspaceCommand } from '@/application/workspace';
import { invoiceMoney } from '@/application/invoice-editor';
import { addDays, civilDate, paymentReceivedDate } from '@/domain/civil-date';
import { getCurrency, readFrozenCurrency } from '@/domain/currency';
import { postedAmount } from '@/domain/money';
import { DomainError } from '@/domain/errors';
import { InvoiceDialog } from '@/features/invoices/InvoiceDialog';
import {
  InvoicePage,
  InvoiceReadError,
} from '@/features/invoices/InvoicePages';
import { currencyField } from '@/features/workspace/fields';
import { WorkspaceGate } from '@/features/workspace/WorkspaceGate';
import { useRead } from '@/features/workspace/useRead';
import { useRequest } from '@/features/workspace/useRequest';
import { useBeforeUnload } from '@/features/workspace/FormEditor';

type Props = {
  ledger: PaymentWorkspace;
  workspace: LocalWorkspace;
  data: LedgerContext;
};
type Mode = 'list' | 'new' | 'detail';

export default function PaymentPages({ mode }: { mode: Mode }) {
  const { invoiceId, paymentId, projectId, planId, customerId } = useParams();
  return (
    <InvoicePage
      title={
        mode === 'list'
          ? projectId
            ? 'Project payments and receipts'
            : planId
              ? 'Recurring payments and receipts'
              : customerId
                ? 'Customer payments and receipts'
                : 'Receipts'
          : mode === 'new'
            ? 'Record payment'
            : 'Payment details'
      }
      back={
        mode === 'list'
          ? projectId
            ? {
                label: 'Back to project',
                to: '/invoices/projects/' + projectId,
              }
            : planId
              ? { label: 'Back to plan', to: '/recurring/' + planId }
              : customerId
                ? {
                    label: 'Back to customer billing',
                    to: '/customers/' + customerId + '/billing',
                  }
                : undefined
          : planId
            ? { label: 'Back to plan', to: '/recurring/' + planId }
            : { label: 'Back to receipts', to: '/receipts' }
      }
      action={
        mode === 'list' && !projectId && !planId && !customerId ? (
          <Link className="button" to="/receipts/new">
            Standalone payment
          </Link>
        ) : undefined
      }
    >
      <WorkspaceGate>
        {(workspace, data) =>
          data && (
            <LoadPayments workspace={workspace} data={data}>
              {(props) =>
                mode === 'list' ? (
                  <PaymentList
                    key={projectId ?? planId ?? customerId ?? 'all'}
                    {...props}
                    projectId={projectId}
                    planId={planId}
                    customerId={customerId}
                  />
                ) : mode === 'new' ? (
                  <LoadForm
                    key={invoiceId ?? planId ?? 'standalone'}
                    {...props}
                    invoiceId={invoiceId}
                    planId={planId}
                  />
                ) : (
                  <PaymentRecord
                    key={paymentId}
                    {...props}
                    id={paymentId ?? ''}
                  />
                )
              }
            </LoadPayments>
          )
        }
      </WorkspaceGate>
    </InvoicePage>
  );
}

function LoadPayments({
  workspace,
  data,
  children,
}: {
  workspace: LocalWorkspace;
  data: LedgerContext;
  children(props: Props): ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const read = useCallback(() => {
    void attempt;
    return workspace.payments();
  }, [workspace, attempt]);
  const { state } = useRead(read);
  if (state.kind === 'error')
    return (
      <InvoiceReadError
        error={state.error}
        retry={() => setAttempt(attempt + 1)}
      />
    );
  if (state.kind === 'loading') return <p role="status">Loading payments…</p>;
  return children({ ledger: state.value, workspace, data });
}

function PaymentList({
  ledger,
  data,
  projectId,
  planId,
  customerId,
}: Props & { projectId?: string; planId?: string; customerId?: string }) {
  const [query, setQuery] = useState<PaymentQuery>({});
  const [pagination, setPagination] = useState<{
    revision: number;
    cursors: PaymentCursor[];
  }>({
    revision: data.settings.ledgerRevision,
    cursors: [],
  });
  const [attempt, setAttempt] = useState(0);
  const { ledgerRevision, generation, locale } = data.settings;
  const businessId = data.business.id;
  const after =
    pagination.revision === ledgerRevision
      ? pagination.cursors.at(-1)
      : undefined;
  const read = useCallback(() => {
    void generation;
    void ledgerRevision;
    void attempt;
    return ledger.listPayments(
      { businessId },
      { ...query, projectId, planId, customerId, after },
    );
  }, [
    ledger,
    businessId,
    generation,
    ledgerRevision,
    attempt,
    query,
    after,
    projectId,
    planId,
    customerId,
  ]);
  const { state } = useRead(read);
  const cursors =
    pagination.revision === ledgerRevision ? pagination.cursors : [];
  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) =>
      String(form.get(name) ?? '').trim() || undefined;
    setQuery({
      prefix: text('prefix'),
      currencyCode: text('currency'),
      from: text('from'),
      through: text('through'),
    });
    setPagination({ revision: ledgerRevision, cursors: [] });
  }
  return (
    <div className="space-y-4">
      <form className="sheet grid gap-3 sm:grid-cols-2" onSubmit={filter}>
        <label>
          <span className="field-label">
            Search customer, invoice, receipt or reference
          </span>
          <input className="control" name="prefix" />
        </label>
        <label>
          <span className="field-label">Currency</span>
          <select className="control" name="currency">
            <option value="">All currencies</option>
            {currencyField.options?.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="field-label">Received from</span>
          <input className="control" name="from" type="date" />
        </label>
        <label>
          <span className="field-label">Received through</span>
          <input className="control" name="through" type="date" />
        </label>
        <div>
          <button className="button button-secondary" type="submit">
            Apply filters
          </button>
        </div>
      </form>
      <p className="text-sm text-muted-foreground">
        Original payments, newest first within each currency. Reversal details
        remain in payment history.
      </p>
      {state.kind === 'loading' && <p role="status">Loading payments…</p>}
      {state.kind === 'error' && (
        <InvoiceReadError
          error={state.error}
          retry={() => setAttempt(attempt + 1)}
        />
      )}
      {state.kind === 'ready' &&
        (state.value.items.length ? (
          <div className="sheet overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="p-2" scope="col">
                    Customer
                  </th>
                  <th className="p-2" scope="col">
                    Received
                  </th>
                  <th className="p-2 text-right" scope="col">
                    Amount
                  </th>
                  <th className="p-2" scope="col">
                    Receipt / status
                  </th>
                </tr>
              </thead>
              <tbody>
                {state.value.items.map((item) => (
                  <tr key={item.id} className="border-b border-border">
                    <td className="p-2 [overflow-wrap:anywhere]">
                      <Link className="text-link" to={'/receipts/' + item.id}>
                        {item.customerName}
                      </Link>
                      {item.reference && (
                        <p className="text-muted-foreground">
                          {item.reference}
                        </p>
                      )}
                    </td>
                    <td className="p-2">{item.effectiveDate}</td>
                    <td className="p-2 text-right tabular-nums">
                      {invoiceMoney(item.amount, item.currency, locale)}
                    </td>
                    <td className="p-2 [overflow-wrap:anywhere]">
                      {item.receipt?.identifier ?? 'No receipt'}
                      <p className="text-muted-foreground">
                        {item.reversed ? 'Reversed' : 'Confirmed'}
                        {item.receipt
                          ? ' · ' + receiptLabel(item.receipt.state)
                          : ''}
                      </p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="sheet">
            <p>No matching payments.</p>
            <p className="text-sm text-muted-foreground">
              Record a standalone payment or open an unpaid invoice.
            </p>
          </div>
        ))}
      <div className="flex gap-2">
        {cursors.length > 0 && (
          <button
            className="button button-secondary"
            onClick={() =>
              setPagination({
                revision: ledgerRevision,
                cursors: cursors.slice(0, -1),
              })
            }
          >
            Previous
          </button>
        )}
        {state.kind === 'ready' && state.value.next && (
          <button
            className="button button-secondary"
            onClick={() =>
              setPagination({
                revision: ledgerRevision,
                cursors: [...cursors, state.value.next!],
              })
            }
          >
            Next
          </button>
        )}
      </div>
    </div>
  );
}

function receiptLabel(state: string) {
  return state === 'pending_pdf'
    ? 'PDF pending'
    : state === 'issued'
      ? 'Issued'
      : state === 'void'
        ? 'Void'
        : state;
}

function eligible(invoice: InvoiceDetail | undefined) {
  return Boolean(
    invoice &&
    invoice.state === 'issued' &&
    invoice.origin !== 'recurring' &&
    invoice.payload &&
    (invoice.settlement === 'open' || invoice.settlement === 'overdue'),
  );
}

function LoadForm(props: Props & { invoiceId?: string; planId?: string }) {
  const { ledger, data, invoiceId, planId, workspace } = props;
  const location = useLocation();
  const indices: unknown = location.state?.periodIndices;
  const [attempt, setAttempt] = useState(0);
  const businessId = data.business.id;
  const { generation, ledgerRevision } = data.settings;
  const read = useCallback(async () => {
    void generation;
    void ledgerRevision;
    void attempt;
    const scope = { businessId };
    const today = await ledger.invoiceToday(scope);
    return {
      today,
      periods: planId
        ? await (
            await workspace.recurring()
          ).reviewPeriodPayment(
            scope,
            planId,
            Array.isArray(indices) ? indices : [],
          )
        : undefined,
      invoice: invoiceId
        ? await ledger.invoiceDetail(scope, invoiceId)
        : undefined,
    };
  }, [
    ledger,
    businessId,
    generation,
    ledgerRevision,
    invoiceId,
    planId,
    indices,
    workspace,
    attempt,
  ]);
  const { state, previous } = useRead(read);
  const value = state.kind === 'ready' ? state.value : previous;
  return (
    <>
      {state.kind === 'error' && (
        <InvoiceReadError
          error={state.error}
          retry={() => setAttempt(attempt + 1)}
        />
      )}
      {!value && state.kind === 'loading' && (
        <p role="status">Loading payment form…</p>
      )}
      {value && (
        <PaymentForm
          {...props}
          today={value.today}
          invoice={value.invoice}
          periods={value.periods}
          fresh={state.kind === 'ready'}
        />
      )}
    </>
  );
}

function CustomerChoice({
  workspace,
  data,
  selected,
  choose,
  disabled,
}: {
  workspace: LocalWorkspace;
  data: LedgerContext;
  selected?: CustomerView;
  choose(customer: CustomerView): void;
  disabled: boolean;
}) {
  const [prefix, setPrefix] = useState('');
  const [cursors, setCursors] = useState<DirectoryCursor[]>([]);
  const [attempt, setAttempt] = useState(0);
  const { ledgerRevision } = data.settings;
  const businessId = data.business.id;
  const read = useCallback(() => {
    void ledgerRevision;
    void attempt;
    return workspace.ledger.listCustomers(
      { businessId },
      { prefix, after: cursors.at(-1) },
    );
  }, [workspace, businessId, ledgerRevision, prefix, cursors, attempt]);
  const { state } = useRead(read);
  return (
    <div className="space-y-2">
      <p className="font-medium">
        Customer: {selected?.name ?? 'Not selected'}
      </p>
      <label>
        <span className="field-label">Search active customers</span>
        <input
          className="control"
          disabled={disabled}
          value={prefix}
          onChange={(event) => {
            setPrefix(event.target.value);
            setCursors([]);
          }}
        />
      </label>
      {state.kind === 'loading' && <p role="status">Searching customers…</p>}
      {state.kind === 'error' && (
        <InvoiceReadError
          error={state.error}
          retry={() => setAttempt(attempt + 1)}
        />
      )}
      {state.kind === 'ready' && (
        <>
          {state.value.items.length ? (
            <div className="max-h-40 overflow-y-auto rounded-md border border-border">
              {state.value.items.map((customer) => (
                <button
                  key={customer.id}
                  type="button"
                  disabled={disabled}
                  className="block w-full border-b border-border p-2 text-left [overflow-wrap:anywhere] hover:bg-accent"
                  aria-pressed={selected?.id === customer.id}
                  onClick={() => choose(customer)}
                >
                  {customer.name}
                </button>
              ))}
            </div>
          ) : (
            <p>
              No matching active customers.{' '}
              <Link className="text-link" to="/customers">
                Manage customers
              </Link>
            </p>
          )}
          <div className="flex gap-2">
            {cursors.length > 0 && (
              <button
                type="button"
                className="button button-secondary"
                disabled={disabled}
                onClick={() => setCursors(cursors.slice(0, -1))}
              >
                Previous
              </button>
            )}
            {state.value.next && (
              <button
                type="button"
                className="button button-secondary"
                disabled={disabled}
                onClick={() => setCursors([...cursors, state.value.next!])}
              >
                Next
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function PaymentForm({
  ledger,
  workspace,
  data,
  invoiceId,
  invoice,
  periods,
  planId,
  today,
  fresh,
}: Props & {
  invoiceId?: string;
  invoice?: InvoiceDetail;
  planId?: string;
  periods?: PeriodPaymentReview;
  today: string;
  fresh: boolean;
}) {
  const navigate = useNavigate();
  const request = useRequest();
  const [customer, setCustomer] = useState<CustomerView>();
  const [currencyCode, setCurrencyCode] = useState(data.settings.currencyCode);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState('Bank transfer');
  const [reference, setReference] = useState('');
  const [purpose, setPurpose] = useState('');
  const [feedback, setFeedback] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [separate, setSeparate] = useState(false);
  const [review, setReview] = useState<{
    input: ConfirmPayment;
    customerName: string;
    candidates: readonly PaymentView[];
    periods?: PeriodPaymentReview;
  }>();
  const leaveRef = useRef(false);
  const busy = Boolean(request.pending || request.retry);
  const dirty = Boolean(
    customer ||
    planId ||
    amount ||
    reference ||
    purpose ||
    date !== today ||
    method !== 'Bank transfer' ||
    currencyCode !== data.settings.currencyCode ||
    review,
  );
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !leaveRef.current &&
      (dirty || busy) &&
      currentLocation.pathname !== nextLocation.pathname,
  );
  useBeforeUnload(dirty || busy);
  const allowed = planId ? Boolean(periods) : !invoiceId || eligible(invoice);
  const currency = periods
    ? readFrozenCurrency(periods.currency)
    : invoiceId && invoice
      ? readFrozenCurrency(invoice.currency)
      : getCurrency(currencyCode);
  const customerName = periods
    ? periods.customerName
    : invoiceId
      ? (invoice?.customerName ?? '')
      : (customer?.name ?? '');
  const current =
    fresh &&
    allowed &&
    review?.input.generation === data.settings.generation &&
    (!planId ||
      (periods &&
        JSON.stringify(periods) === JSON.stringify(review.periods))) &&
    (!invoiceId ||
      (review.input.allocation.kind === 'allocated' &&
        review.input.allocation.targets[0]?.kind === 'invoice' &&
        review.input.allocation.targets[0].expectedRevision ===
          invoice?.revision));
  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !fresh || !allowed) return;
    setFeedback('');
    setAccepted(false);
    setSeparate(false);
    let input: ConfirmPayment;
    try {
      const receivedDate = paymentReceivedDate(date, today);
      const customerId = periods
        ? periods.customerId
        : invoiceId
          ? invoice?.payload?.customer.id
          : customer?.id;
      if (
        !customerId ||
        !method.trim() ||
        (!invoiceId && !planId && !purpose.trim())
      ) {
        setFeedback(
          'Choose a customer and enter a payment method and purpose where required.',
        );
        return;
      }
      const value = postedAmount(
        periods ? periods.amount : invoiceId ? invoice?.total : amount.trim(),
        currency,
        'positive',
      );
      input = {
        ...workspaceCommand(data),
        customerId,
        currencyCode: currency.code,
        frozenScale: currency.scale,
        amount: value,
        receivedDate,
        method: method.trim(),
        reference: reference.trim() || undefined,
        confirmed: true,
        allocation: periods
          ? { kind: 'allocated', targets: [...periods.targets] }
          : invoiceId && invoice
            ? {
                kind: 'allocated',
                targets: [
                  {
                    kind: 'invoice',
                    invoiceId,
                    expectedRevision: invoice.revision,
                    amount: value,
                  },
                ],
              }
            : { kind: 'standalone', purpose: purpose.trim() },
      };
    } catch (error) {
      setFeedback(
        error instanceof DomainError ? error.message : ledgerMessage(error),
      );
      return;
    }
    request.submit(async () => {
      const candidates = await ledger.duplicateCandidates(
        { businessId: input.businessId },
        duplicateInput(input),
      );
      return () => setReview({ input, customerName, candidates, periods });
    });
  }
  function confirm(withReceipt: boolean) {
    if (
      !review ||
      !current ||
      !accepted ||
      busy ||
      (review.candidates.length && !separate)
    )
      return;
    const input: ConfirmPayment = {
      ...review.input,
      reviewedCandidateIds: review.candidates.map(({ id }) => id),
    };
    const receiptCommand = { ...workspaceCommand(data) };
    const finaliseId = crypto.randomUUID();
    request.submit(async () => {
      let saved;
      try {
        saved = await ledger.confirmPayment(input);
      } catch (error) {
        if (
          error instanceof LedgerError &&
          error.code === 'duplicate_payment'
        ) {
          return () => {
            setReview(undefined);
            setFeedback(
              'Potential duplicate payments changed. Review the payment again before confirming.',
            );
          };
        }
        throw error;
      }
      let notice = 'Payment confirmed.';
      if (withReceipt) {
        try {
          const result = await ledger.issuance.issue(
            { ...receiptCommand, paymentId: saved.id },
            finaliseId,
          );
          notice =
            result.state === 'issued'
              ? 'Payment confirmed and receipt issued.'
              : 'Payment confirmed. Check the receipt status below.';
        } catch (error) {
          // Never present a successful payment as failed merely because its receipt failed.
          notice =
            error instanceof LedgerError &&
            error.detail === 'numbering recovery required'
              ? 'Payment confirmed. ' + ledgerMessage(error)
              : 'Payment confirmed. Receipt generation did not complete. Check its status and retry here.';
        }
      }
      return () => {
        leaveRef.current = true;
        void navigate('/receipts/' + saved.id, {
          replace: true,
          state: { paymentNotice: notice },
        });
      };
    });
  }
  return (
    <div className="max-w-2xl space-y-4">
      {!allowed && (
        <p role="alert">
          The selected obligation is unavailable. Recurring invoices are settled
          through their billing periods.
        </p>
      )}
      <form className="sheet space-y-4" onSubmit={prepare}>
        <fieldset disabled={busy || !allowed} className="space-y-4">
          {periods ? (
            <div className="space-y-2">
              <p className="font-medium">{periods.customerName}</p>
              <p>{periods.description}</p>
              <PeriodAllocationList
                review={periods}
                locale={data.settings.locale}
              />
              <p className="text-lg font-semibold">
                {invoiceMoney(
                  periods.amount,
                  periods.currency,
                  data.settings.locale,
                )}
              </p>
              <p className="text-sm text-muted-foreground">
                Settle the selected whole periods in one payment.
              </p>
            </div>
          ) : invoiceId && invoice ? (
            <div>
              <p className="font-medium">{invoice.customerName}</p>
              <p>{invoice.identifier}</p>
              <p className="text-lg font-semibold">
                {invoiceMoney(
                  invoice.total,
                  invoice.currency,
                  data.settings.locale,
                )}
              </p>
              <p className="text-sm text-muted-foreground">
                Record the entire outstanding invoice amount.
              </p>
            </div>
          ) : (
            <>
              <CustomerChoice
                workspace={workspace}
                data={data}
                selected={customer}
                choose={setCustomer}
                disabled={busy}
              />
              <label>
                <span className="field-label">Currency</span>
                <select
                  className="control"
                  value={currencyCode}
                  onChange={(event) => setCurrencyCode(event.target.value)}
                >
                  {currencyField.options?.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="field-label">Amount received</span>
                <input
                  className="control"
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  required
                />
              </label>
              <label>
                <span className="field-label">Payment purpose</span>
                <textarea
                  className="control"
                  rows={2}
                  maxLength={4096}
                  required
                  value={purpose}
                  onChange={(event) => setPurpose(event.target.value)}
                />
              </label>
            </>
          )}
          <label>
            <span className="field-label">Received date</span>
            <input
              className="control"
              type="date"
              min="0001-01-01"
              max={today}
              required
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label>
            <span className="field-label">Payment method</span>
            <input
              className="control"
              maxLength={4096}
              required
              value={method}
              onChange={(event) => setMethod(event.target.value)}
            />
          </label>
          <label>
            <span className="field-label">Reference (optional)</span>
            <input
              className="control"
              maxLength={4096}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </label>
        </fieldset>
        <p className="text-sm text-muted-foreground">
          Record a payment only after verifying that you actually received it.
          This does not connect to your bank.
        </p>
        <button
          className="button"
          type="submit"
          disabled={busy || !fresh || !allowed}
        >
          Review payment
        </button>
        {feedback && <p role="alert">{feedback}</p>}
        {!review && request.error && <p role="alert">{request.error}</p>}
        {!review && request.retry && (
          <button
            type="button"
            className="button button-secondary"
            onClick={request.retry}
          >
            Retry same request
          </button>
        )}
      </form>
      {review && (
        <InvoiceDialog
          title="Confirm received payment"
          description="Check the recorded transfer before confirming. This creates a financial record."
          close={() => {
            setReview(undefined);
            request.clearError();
          }}
          busy={busy}
          wide
        >
          <div className="space-y-3">
            <p className="font-semibold">{review.customerName}</p>
            <p className="text-lg font-semibold">
              {invoiceMoney(
                review.input.amount,
                currency,
                data.settings.locale,
              )}
            </p>
            <p>
              Received {review.input.receivedDate} · {review.input.method}
            </p>
            {review.input.reference && (
              <p>Reference: {review.input.reference}</p>
            )}
            {review.input.allocation.kind === 'standalone' && (
              <p>Purpose: {review.input.allocation.purpose}</p>
            )}
            {invoice?.identifier && <p>Invoice: {invoice.identifier}</p>}
            {review.periods && (
              <PeriodAllocationList
                review={review.periods}
                locale={data.settings.locale}
              />
            )}
            {review.candidates.length > 0 && (
              <div className="space-y-2 border border-border rounded-md p-3">
                <p className="font-semibold">Possible duplicate payments</p>
                {review.candidates.map((candidate) => (
                  <p
                    key={candidate.id}
                    className="text-sm [overflow-wrap:anywhere]"
                  >
                    {candidate.receiptInputs?.customer.name} ·{' '}
                    {candidate.effectiveDate} ·{' '}
                    {invoiceMoney(
                      candidate.amount,
                      candidate.currency,
                      data.settings.locale,
                    )}{' '}
                    · {candidate.receiptInputs?.reference ?? 'No reference'}
                  </p>
                ))}
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={separate}
                    disabled={busy}
                    onChange={(event) => setSeparate(event.target.checked)}
                  />{' '}
                  These are separate transfers, not the same payment.
                </label>
              </div>
            )}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={accepted && Boolean(current)}
                disabled={busy || !current}
                onChange={(event) => setAccepted(event.target.checked)}
              />{' '}
              I confirm that this payment was received.
            </label>
            {!current && (
              <p role="alert">
                The ledger or invoice changed. Close and review again.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                className="button button-secondary"
                type="button"
                disabled={
                  busy ||
                  !current ||
                  !accepted ||
                  Boolean(review.candidates.length && !separate)
                }
                onClick={() => confirm(false)}
              >
                Confirm payment only
              </button>
              <button
                className="button"
                type="button"
                disabled={
                  busy ||
                  !current ||
                  !accepted ||
                  Boolean(review.candidates.length && !separate)
                }
                onClick={() => confirm(true)}
              >
                Confirm and generate receipt
              </button>
            </div>
            {request.pending && <p role="status">Recording payment…</p>}
            {request.error && <p role="alert">{request.error}</p>}
            {request.retry && (
              <button
                className="button button-secondary"
                onClick={request.retry}
              >
                Retry same request
              </button>
            )}
          </div>
        </InvoiceDialog>
      )}
      {blocker.state === 'blocked' && (
        <InvoiceDialog
          title="Leave payment form?"
          description="Unsaved values will be lost. If a request is uncertain, stay to verify it first."
          safeLabel="Stay"
          close={blocker.reset}
        >
          <button className="button" onClick={blocker.proceed}>
            Discard and leave
          </button>
        </InvoiceDialog>
      )}
    </div>
  );
}

function PeriodAllocationList({
  review,
  locale,
}: {
  review: PeriodPaymentReview;
  locale: string;
}) {
  return (
    <ul className="divide-y divide-border rounded-md border border-border p-2">
      {review.periods.map((period) => (
        <li
          key={period.index}
          className="flex flex-wrap justify-between gap-2 py-2"
        >
          <span>
            {period.start} – {addDays(period.endExclusive, -1)}
          </span>
          <span className="tabular-nums [overflow-wrap:anywhere]">
            {invoiceMoney(period.amount, review.currency, locale)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function receiptNotice(result: ReceiptResult) {
  if (result.state === 'issued')
    return 'error' in result
      ? 'Receipt issued; original retrieval needs retry.'
      : 'Receipt issued.';
  if (result.state === 'pending_pdf')
    return 'Payment remains confirmed. PDF generation failed; retry the same receipt.';
  return 'The payment was reversed. No new receipt can be issued.';
}

function PaymentRecord({ ledger, data, id }: Props & { id: string }) {
  const location = useLocation();
  const [notice, setNotice] = useState(
    typeof location.state?.paymentNotice === 'string'
      ? location.state.paymentNotice
      : '',
  );
  const [attempt, setAttempt] = useState(0);
  const [reverse, setReverse] = useState<{
    detail: PaymentDetail;
    today: string;
  }>();
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [dateError, setDateError] = useState('');
  const request = useRequest();
  const businessId = data.business.id;
  const { generation, ledgerRevision, locale } = data.settings;
  const read = useCallback(async () => {
    void generation;
    void ledgerRevision;
    void attempt;
    const scope = { businessId };
    return {
      detail: await ledger.paymentDetail(scope, id),
      today: await ledger.invoiceToday(scope),
    };
  }, [ledger, businessId, id, generation, ledgerRevision, attempt]);
  const { state, previous } = useRead(read);
  const current = state.kind === 'ready' ? state.value : previous;
  if (!current)
    return state.kind === 'error' ? (
      <InvoiceReadError
        error={state.error}
        retry={() => setAttempt(attempt + 1)}
      />
    ) : (
      <p role="status">Loading payment…</p>
    );
  const { detail, today } = current;
  const { payment, receipt, reversal } = detail;
  const input = payment.receiptInputs;
  const locked =
    state.kind !== 'ready' || Boolean(request.pending || request.retry);
  const sameGeneration = detail.generation === generation;
  const money = (value: string) =>
    invoiceMoney(value, payment.currency, input?.locale ?? locale);
  function issue() {
    const command = workspaceCommand(data);
    const finalise = crypto.randomUUID();
    setNotice('');
    request.submit(async () => {
      const result =
        receipt?.document.state === 'pending_pdf'
          ? await ledger.issuance.retryPending(command, id)
          : await ledger.issuance.issue(
              { ...command, paymentId: id },
              finalise,
            );
      return () => {
        setNotice(receiptNotice(result));
        setAttempt((value) => value + 1);
      };
    });
  }
  function download() {
    if (!receipt) return;
    const doc = receipt.document;
    request.submit(async () => {
      const { metadata, blob } = await ledger.original({ businessId }, doc.id);
      if (
        metadata.kind !== 'receipt' ||
        metadata.ownerId !== receipt.id ||
        metadata.sha256 !== doc.sha256 ||
        !metadata.filename
      )
        throw new LedgerError('corrupt_record', false, 'receipt original');
      return () => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = metadata.filename!;
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
    });
  }
  const reverseCurrent =
    !locked &&
    sameGeneration &&
    reverse?.detail.generation === generation &&
    reverse.today === today &&
    !reversal;
  function correct() {
    if (!reverseCurrent || !reason.trim()) return;
    try {
      civilDate(date);
      if (date < payment.effectiveDate || date > today) {
        setDateError(
          'Choose a reversal date between receipt of payment and today.',
        );
        return;
      }
    } catch {
      setDateError('Choose a valid reversal date.');
      return;
    }
    const command = {
      ...workspaceCommand(data),
      paymentId: id,
      today,
      effectiveDate: date,
      reason: reason.trim(),
    };
    request.submit(async () => {
      await ledger.reversePayment(command);
      return () => {
        setReverse(undefined);
        setNotice('Payment reversed in the ledger.');
        setAttempt((value) => value + 1);
      };
    });
  }
  return (
    <div className="max-w-3xl space-y-4">
      {state.kind === 'error' && (
        <InvoiceReadError
          error={state.error}
          retry={() => setAttempt(attempt + 1)}
        />
      )}
      <div className="sheet space-y-3">
        <h2 className="text-lg font-semibold [overflow-wrap:anywhere]">
          {input?.customer.name ?? 'Payment'}
        </h2>
        <p className="text-2xl font-semibold tabular-nums [overflow-wrap:anywhere]">
          {money(payment.amount)}
        </p>
        <p>
          {reversal ? 'Reversed payment' : 'Confirmed payment'} · Received{' '}
          {payment.effectiveDate}
        </p>
        {input?.method && (
          <p className="[overflow-wrap:anywhere]">Method: {input.method}</p>
        )}
        {input?.reference && (
          <p className="[overflow-wrap:anywhere]">
            Reference: {input.reference}
          </p>
        )}
        {input?.purpose && (
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            Purpose: {input.purpose}
          </p>
        )}
        {input?.allocations.map((allocation) => (
          <div
            className="border-t border-border pt-2 [overflow-wrap:anywhere]"
            key={allocation.id}
          >
            {allocation.targetKind === 'invoice' ? (
              <Link
                className="text-link"
                to={'/invoices/' + allocation.targetId}
              >
                {allocation.identifier ?? 'Linked invoice'}
              </Link>
            ) : (
              allocation.period && (
                <>
                  <Link
                    className="text-link"
                    to={'/recurring/' + allocation.period.planId}
                  >
                    {allocation.period.description}
                  </Link>
                  <p>
                    Billing period {allocation.period.start} to{' '}
                    {addDays(allocation.period.endExclusive, -1)}
                  </p>
                  {allocation.identifier && (
                    <p>Invoice {allocation.identifier}</p>
                  )}
                </>
              )
            )}
            {allocation.stage && (
              <p>
                {allocation.stage.stage === 'deposit'
                  ? 'Project deposit'
                  : 'Project final balance'}{' '}
                ·{' '}
                <Link
                  className="text-link"
                  to={'/invoices/projects/' + allocation.stage.projectId}
                >
                  {allocation.stage.description}
                </Link>
              </p>
            )}
            <p>{money(allocation.amount)}</p>
          </div>
        ))}
      </div>
      <div className="sheet space-y-3">
        <h2 className="font-semibold">Receipt</h2>
        <p className="[overflow-wrap:anywhere]">
          {receipt
            ? receipt.payload.identifier +
              ' · ' +
              receiptLabel(receipt.document.state)
            : 'No receipt has been issued.'}
        </p>
        {receipt?.document.state === 'issued' &&
          receipt.document.artifact === 'original' && (
            <button className="button" disabled={locked} onClick={download}>
              Download original PDF
            </button>
          )}
        {receipt?.document.state === 'issued' &&
          receipt.document.artifact !== 'original' && (
            <p role="alert">The original PDF is unavailable.</p>
          )}
        {!reversal &&
          (!receipt || receipt.document.state === 'pending_pdf') && (
            <button
              className="button"
              disabled={locked || !sameGeneration}
              onClick={issue}
            >
              {receipt ? 'Retry PDF' : 'Generate receipt'}
            </button>
          )}
        {reversal && (
          <p className="text-muted-foreground">
            No new receipt can be issued for a reversed payment. Any issued
            original remains historical evidence.
          </p>
        )}
      </div>
      {reversal ? (
        <div className="sheet space-y-2">
          <h2 className="font-semibold">Reversal</h2>
          <p className="font-medium">{money(reversal.amount)}</p>
          <p>Effective {reversal.effectiveDate}</p>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {reversal.reason}
          </p>
        </div>
      ) : (
        <button
          className="button button-secondary"
          disabled={locked || !sameGeneration}
          onClick={() => {
            setReverse({ detail, today });
            setReason('');
            setDate(today);
            setDateError('');
            setNotice('');
          }}
        >
          Reverse payment
        </button>
      )}
      {notice && <p role="status">{notice}</p>}
      {request.pending && <p role="status">Processing…</p>}
      {!reverse && request.error && <p role="alert">{request.error}</p>}
      {!reverse && request.retry && (
        <button className="button button-secondary" onClick={request.retry}>
          Retry same request
        </button>
      )}
      {reverse && (
        <InvoiceDialog
          title="Reverse this payment?"
          description="This records a full ledger correction and reopens eligible obligations. It does not send a bank refund. An issued receipt is retained and a pending receipt is voided."
          busy={Boolean(request.pending || request.retry)}
          close={() => {
            setReverse(undefined);
            request.clearError();
          }}
        >
          <div className="space-y-3">
            <p className="font-semibold">{money(payment.amount)}</p>
            <label>
              <span className="field-label">Effective date</span>
              <input
                className="control"
                type="date"
                min={payment.effectiveDate}
                max={today}
                value={date}
                onChange={(event) => {
                  setDate(event.target.value);
                  setDateError('');
                }}
                disabled={Boolean(request.pending || request.retry)}
              />
            </label>
            <label>
              <span className="field-label">Reason</span>
              <textarea
                className="control"
                value={reason}
                maxLength={4096}
                onChange={(event) => setReason(event.target.value)}
                disabled={Boolean(request.pending || request.retry)}
              />
            </label>
            {dateError && <p role="alert">{dateError}</p>}
            <button
              className="button"
              disabled={!reverseCurrent || !reason.trim()}
              onClick={correct}
            >
              Confirm full reversal
            </button>
            {request.error && <p role="alert">{request.error}</p>}
            {request.retry && (
              <button
                className="button button-secondary"
                onClick={request.retry}
              >
                Retry same request
              </button>
            )}
          </div>
        </InvoiceDialog>
      )}
    </div>
  );
}
