import { useCallback, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import type {
  CustomerView,
  DirectoryQuery,
  InvoiceDetail,
  LedgerContext,
  PlanInput,
} from '@/application/ledger';
import { LedgerError } from '@/application/ledger';
import type {
  PeriodItem,
  PlanCursor,
  PlanDetail,
  RecurringLedger,
} from '@/application/recurring-workspace';
import { MAX_SELECTED_PERIODS } from '@/application/recurring-workspace';
import type { LocalWorkspace } from '@/app/providers/ledger-context';
import type { Cadence, PlanState } from '@/domain/recurring';
import { createRecurringSchedule, recurringPeriod } from '@/domain/recurring';
import { getCurrency } from '@/domain/currency';
import { addDays, civilDate } from '@/domain/civil-date';
import { DomainError } from '@/domain/errors';
import { invoiceMoney } from '@/application/invoice-editor';
import { ledgerMessage, workspaceCommand } from '@/application/workspace';
import {
  InvoicePage,
  InvoiceReadError,
} from '@/features/invoices/InvoicePages';
import { InvoiceDialog } from '@/features/invoices/InvoiceDialog';
import { InvoicePicker } from '@/features/invoices/InvoicePicker';
import { WorkspaceGate } from '@/features/workspace/WorkspaceGate';
import { currencyField } from '@/features/workspace/fields';
import { useBeforeUnload } from '@/features/workspace/FormEditor';
import { useRead } from '@/features/workspace/useRead';
import { useRequest } from '@/features/workspace/useRequest';

type Props = {
  ledger: RecurringLedger;
  workspace: LocalWorkspace;
  data: LedgerContext;
};
type Mode = 'list' | 'new' | 'detail' | 'draft';
const root = '/recurring';

export default function RecurringPages({ mode }: { mode: Mode }) {
  const { planId, index, draftId, customerId } = useParams();
  return (
    <InvoicePage
      title={
        mode === 'list'
          ? customerId
            ? 'Customer recurring plans'
            : 'Recurring'
          : mode === 'new'
            ? 'New billing plan'
            : mode === 'draft'
              ? 'Period invoice draft'
              : 'Billing plan'
      }
      back={
        mode === 'list'
          ? customerId
            ? {
                label: 'Back to customer billing',
                to: '/customers/' + customerId + '/billing',
              }
            : undefined
          : {
              label: mode === 'draft' ? 'Back to plan' : 'Back to recurring',
              to: mode === 'draft' ? root + '/' + planId : root,
            }
      }
      action={
        mode === 'list' &&
        !customerId && (
          <Link className="button" to={root + '/new'}>
            New billing plan
          </Link>
        )
      }
    >
      <WorkspaceGate>
        {(workspace, data) =>
          data && (
            <Access workspace={workspace} data={data}>
              {(props) =>
                mode === 'list' ? (
                  <PlanList
                    key={customerId ?? 'all'}
                    {...props}
                    customerId={customerId}
                  />
                ) : mode === 'new' ? (
                  <NewPlan {...props} />
                ) : (
                  <LoadPlan
                    key={[planId, index, draftId, mode].join('/')}
                    {...props}
                    id={planId ?? ''}
                    mode={mode}
                    rawIndex={index}
                    draftId={draftId}
                  />
                )
              }
            </Access>
          )
        }
      </WorkspaceGate>
    </InvoicePage>
  );
}

function Access({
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
    return workspace.recurring();
  }, [workspace, attempt]);
  const { state } = useRead(read);
  if (state.kind === 'error')
    return (
      <InvoiceReadError
        error={state.error}
        retry={() => setAttempt(attempt + 1)}
      />
    );
  if (state.kind === 'loading')
    return <p role="status">Loading recurring billing…</p>;
  return children({ ledger: state.value, workspace, data });
}

function useGuard(dirty: boolean, busy: boolean) {
  const leaveRef = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !leaveRef.current &&
      (dirty || busy) &&
      currentLocation.pathname !== nextLocation.pathname,
  );
  useBeforeUnload(dirty || busy);
  return {
    leaveRef,
    dialog:
      blocker.state === 'blocked' ? (
        <InvoiceDialog
          title="Leave this form?"
          description="Unsaved changes will be lost. Stay to resolve an uncertain save."
          safeLabel="Stay"
          close={blocker.reset}
        >
          <button className="button" disabled={busy} onClick={blocker.proceed}>
            Discard and leave
          </button>
        </InvoiceDialog>
      ) : null,
  };
}

function RequestFeedback({
  request,
}: {
  request: ReturnType<typeof useRequest>;
}) {
  return (
    <>
      {request.pending && <p role="status">Processing…</p>}
      {request.error && <p role="alert">{request.error}</p>}
      {request.retry && (
        <button
          type="button"
          className="button button-secondary"
          onClick={request.retry}
        >
          Retry same request
        </button>
      )}
    </>
  );
}

function PlanList({
  ledger,
  data,
  customerId,
}: Props & { customerId?: string }) {
  const [prefix, setPrefix] = useState('');
  const [pagination, setPagination] = useState<{
    version: string;
    cursors: PlanCursor[];
  }>({ version: '', cursors: [] });
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState('');
  const request = useRequest();
  const version = data.settings.generation + ':' + data.settings.ledgerRevision;
  const cursors =
    pagination.version === version ? pagination.cursors : undefined;
  const businessId = data.business.id;
  const read = useCallback(() => {
    void version;
    void attempt;
    return ledger.listPlans(
      { businessId },
      { customerId, prefix, after: cursors?.at(-1) },
    );
  }, [ledger, businessId, version, attempt, prefix, cursors, customerId]);
  const { state } = useRead(read);
  function reconcile() {
    const generation = data.settings.generation;
    setNotice('');
    request.submit(async () => {
      await ledger.reconcileAll({ businessId }, generation);
      return () => {
        setAttempt((n) => n + 1);
        setNotice('Billing periods reconciled through business today.');
      };
    });
  }
  return (
    <div className="space-y-4">
      <div className="sheet space-y-3">
        <label>
          <span className="field-label">Search plan or customer</span>
          <input
            className="control"
            maxLength={65536}
            value={prefix}
            onChange={(event) => {
              setPrefix(event.target.value);
              setPagination({ version, cursors: [] });
            }}
          />
        </label>
        <button
          className="button button-secondary"
          disabled={Boolean(request.pending || request.retry)}
          onClick={reconcile}
        >
          Reconcile billing periods
        </button>
        <p className="text-sm text-muted-foreground">
          Reconciliation creates due billing periods only. It does not issue
          invoices, confirm payments or send reminders.
        </p>
        {notice && <p role="status">{notice}</p>}
        <RequestFeedback request={request} />
      </div>
      {state.kind === 'loading' && <p role="status">Loading plans…</p>}
      {state.kind === 'error' && (
        <InvoiceReadError
          error={state.error}
          retry={() => setAttempt(attempt + 1)}
        />
      )}
      {state.kind === 'ready' &&
        (state.value.items.length ? (
          <div className="sheet divide-y divide-border">
            {state.value.items.map((plan) => (
              <div
                key={plan.id}
                className="flex flex-wrap justify-between gap-3 py-3"
              >
                <div className="min-w-0">
                  <Link
                    className="text-link font-medium [overflow-wrap:anywhere]"
                    to={root + '/' + plan.id}
                  >
                    {plan.schedule.description}
                  </Link>
                  <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    {plan.customerName} · {plan.schedule.cadence} · {plan.state}
                  </p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">
                    Latest scheduled charge
                  </p>
                  <p className="font-semibold tabular-nums [overflow-wrap:anywhere]">
                    {invoiceMoney(
                      plan.schedule.prices.at(-1)!.amount,
                      plan.schedule.currency,
                      data.settings.locale,
                    )}
                  </p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="sheet">No matching billing plans.</div>
        ))}
      <div className="flex gap-2">
        {Boolean(cursors?.length) && (
          <button
            className="button button-secondary"
            onClick={() =>
              setPagination({ version, cursors: cursors!.slice(0, -1) })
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
                version,
                cursors: [...(cursors ?? []), state.value.next!],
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

function NewPlan({ ledger, workspace, data }: Props) {
  const navigate = useNavigate();
  const request = useRequest();
  const [generation] = useState(data.settings.generation);
  const [dateAttempt, setDateAttempt] = useState(0);
  const timezone = data.business.timezone;
  const readToday = useCallback(async () => {
    void timezone;
    void dateAttempt;
    const invoices = await workspace.invoices();
    return invoices.invoiceToday({ businessId: data.business.id });
  }, [workspace, data.business.id, timezone, dateAttempt]);
  const { state: todayState } = useRead(readToday);
  const [customer, setCustomer] = useState<CustomerView>();
  const [picker, setPicker] = useState(false);
  const [description, setDescription] = useState('');
  const [currency, setCurrency] = useState(data.settings.currencyCode);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [cadence, setCadence] = useState<Cadence>('monthly');
  const [dueMode, setDueMode] = useState<'end_of_period' | 'fixed_day'>(
    'end_of_period',
  );
  const [day, setDay] = useState('31');
  const [charge, setCharge] = useState('');
  const [dirty, setDirty] = useState(false);
  const [feedback, setFeedback] = useState('');
  const busy = Boolean(request.pending || request.retry);
  const guard = useGuard(dirty, busy);
  const today = todayState.kind === 'ready' ? todayState.value : '';
  const anchor = start || today;
  const allowed = Boolean(today && generation === data.settings.generation);
  const readCustomers = useCallback(
    (query: DirectoryQuery) =>
      workspace.ledger.listCustomers({ businessId: data.business.id }, query),
    [workspace, data.business.id],
  );
  function input(): PlanInput {
    if (!customer || !description.trim())
      throw new LedgerError(
        'validation',
        false,
        'Choose a customer and enter a description.',
      );
    if (dueMode === 'fixed_day' && !/^\d+$/.test(day))
      throw new LedgerError('validation', false, 'Enter a valid billing day.');
    const value: PlanInput = {
      customerId: customer.id,
      description: description.trim(),
      currencyCode: currency,
      start: anchor,
      end: end || undefined,
      cadence,
      due:
        dueMode === 'end_of_period'
          ? { kind: dueMode }
          : { kind: dueMode, day: Number(day) },
      initialCharge: charge.trim(),
    };
    createRecurringSchedule(
      {
        ...value,
        planId: 'preview',
        businessId: data.business.id,
        currency: getCurrency(currency),
      },
      value.initialCharge,
    );
    return value;
  }
  let preview: ReturnType<typeof recurringPeriod> | undefined;
  try {
    const value = input();
    preview = recurringPeriod(
      createRecurringSchedule(
        {
          ...value,
          planId: 'preview',
          businessId: data.business.id,
          currency: getCurrency(currency),
        },
        value.initialCharge,
      ),
      0,
    );
  } catch {
    /* incomplete form */
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!allowed || busy) return;
    setFeedback('');
    let value: PlanInput;
    try {
      value = input();
    } catch (error) {
      setFeedback(
        error instanceof DomainError
          ? error.message
          : error instanceof LedgerError
            ? (error.detail ?? ledgerMessage(error))
            : ledgerMessage(error),
      );
      return;
    }
    const command = workspaceCommand(data);
    request.submit(async () => {
      const saved = await ledger.createPlan({ ...command, value });
      let reconciliationFailed = false;
      try {
        await ledger.reconcilePlan(
          { businessId: command.businessId },
          saved.id,
          command.generation,
        );
      } catch {
        reconciliationFailed = true;
      }
      return () => {
        guard.leaveRef.current = true;
        void navigate(root + '/' + saved.id, {
          replace: true,
          state: { reconciliationFailed },
        });
      };
    });
  }
  return (
    <div className="max-w-2xl space-y-4">
      {todayState.kind === 'error' ? (
        <InvoiceReadError
          error={todayState.error}
          retry={() => setDateAttempt((attempt) => attempt + 1)}
        />
      ) : (
        !allowed && (
          <p role="status">
            Waiting for the current business date, or the workspace has changed.
            Reopen the form if necessary.
          </p>
        )
      )}
      <form
        className="sheet space-y-4"
        onSubmit={save}
        onChange={() => setDirty(true)}
      >
        <fieldset disabled={busy || !allowed} className="space-y-4">
          <div>
            <span className="field-label">Customer</span>
            <p className="mb-2 [overflow-wrap:anywhere]">
              {customer?.name ?? 'Not selected'}
            </p>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setPicker(true)}
            >
              Choose customer
            </button>
          </div>
          <label>
            <span className="field-label">Billing description</span>
            <textarea
              className="control"
              maxLength={4096}
              required
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <label>
            <span className="field-label">Currency</span>
            <select
              className="control"
              value={currency}
              onChange={(event) => setCurrency(event.target.value)}
            >
              {currencyField.options?.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="field-label">Charge per period</span>
            <input
              className="control"
              inputMode="decimal"
              required
              value={charge}
              onChange={(event) => setCharge(event.target.value)}
            />
          </label>
          <label>
            <span className="field-label">Billing cadence</span>
            <select
              className="control"
              value={cadence}
              onChange={(event) => {
                const value = event.target.value as Cadence;
                setCadence(value);
                setDay(value === 'weekly' ? '7' : '31');
              }}
            >
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="annual">Annual</option>
            </select>
          </label>
          <label>
            <span className="field-label">First period start</span>
            <input
              className="control"
              type="date"
              required
              value={anchor}
              onChange={(event) => setStart(event.target.value)}
            />
          </label>
          <label>
            <span className="field-label">Last eligible start (optional)</span>
            <input
              className="control"
              type="date"
              min={anchor}
              value={end}
              onChange={(event) => setEnd(event.target.value)}
            />
          </label>
          <label>
            <span className="field-label">Payment due rule</span>
            <select
              className="control"
              value={dueMode}
              onChange={(event) =>
                setDueMode(event.target.value as typeof dueMode)
              }
            >
              <option value="end_of_period">Last included day of period</option>
              <option value="fixed_day">
                {cadence === 'weekly' ? 'Fixed weekday' : 'Fixed day of month'}
              </option>
            </select>
          </label>
          {dueMode === 'fixed_day' &&
            (cadence === 'weekly' ? (
              <label>
                <span className="field-label">Due weekday</span>
                <select
                  className="control"
                  value={day}
                  onChange={(event) => setDay(event.target.value)}
                >
                  {[
                    'Monday',
                    'Tuesday',
                    'Wednesday',
                    'Thursday',
                    'Friday',
                    'Saturday',
                    'Sunday',
                  ].map((name, i) => (
                    <option key={name} value={i + 1}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label>
                <span className="field-label">Due day of month</span>
                <input
                  className="control"
                  type="number"
                  min="1"
                  max="31"
                  required
                  value={day}
                  onChange={(event) => setDay(event.target.value)}
                />
              </label>
            ))}
        </fieldset>
        {preview && (
          <div className="rounded-md border border-border p-3 space-y-1">
            <p className="font-medium">First billing period</p>
            <p>
              {preview.start} – {preview.endInclusive}
            </p>
            <p>
              Due {preview.dueDate} ·{' '}
              {invoiceMoney(
                preview.amount,
                preview.currency,
                data.settings.locale,
              )}
            </p>
          </div>
        )}
        <p className="text-sm text-muted-foreground">
          The original start anchors future dates, including month-end clamping.
          Each eligible period has its full charge. Customer, currency, cadence
          and due rule are fixed after creation.
        </p>
        <button className="button" type="submit" disabled={!allowed || busy}>
          Create billing plan
        </button>
        {feedback && <p role="alert">{feedback}</p>}
        <RequestFeedback request={request} />
      </form>
      {picker && (
        <InvoicePicker
          kind="customer"
          readPage={readCustomers}
          choose={(value) => {
            setCustomer(value);
            setDirty(true);
            setPicker(false);
          }}
          close={() => setPicker(false)}
          create={
            <p>
              Create a customer in{' '}
              <Link className="text-link" to="/customers">
                Customers
              </Link>{' '}
              before returning.
            </p>
          }
        />
      )}
      {guard.dialog}
    </div>
  );
}

function LoadPlan(
  props: Props & {
    id: string;
    mode: Mode;
    rawIndex?: string;
    draftId?: string;
  },
) {
  const { ledger, data, id, rawIndex, draftId, mode } = props;
  const [attempt, setAttempt] = useState(0);
  const version = data.settings.generation + ':' + data.settings.ledgerRevision;
  const read = useCallback(async () => {
    void version;
    void attempt;
    const scope = { businessId: data.business.id };
    const plan = await ledger.planDetail(scope, id);
    const period =
      mode === 'draft'
        ? await ledger.periodDetail(
            scope,
            id,
            rawIndex !== undefined && /^\d+$/.test(rawIndex)
              ? Number(rawIndex)
              : -1,
          )
        : undefined;
    const draft = draftId
      ? await ledger.invoiceDetail(scope, draftId)
      : undefined;
    return { plan, period, draft };
  }, [ledger, data.business.id, id, rawIndex, draftId, mode, version, attempt]);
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
        <p role="status">Loading billing plan…</p>
      )}
      {value &&
        (mode === 'draft' && value.period ? (
          <DraftForm
            {...props}
            plan={value.plan}
            period={value.period}
            draft={value.draft}
            fresh={state.kind === 'ready'}
          />
        ) : mode === 'detail' ? (
          <PlanRecord
            {...props}
            plan={value.plan}
            fresh={state.kind === 'ready'}
            reload={() => setAttempt((n) => n + 1)}
          />
        ) : null)}
    </>
  );
}

function DraftForm({
  ledger,
  data,
  plan,
  period,
  draft,
  draftId,
  fresh,
}: Props & {
  plan: PlanDetail;
  period: PeriodItem;
  draft?: InvoiceDetail;
  draftId?: string;
  fresh: boolean;
}) {
  const navigate = useNavigate();
  const request = useRequest();
  const [baseline] = useState(
    JSON.stringify({
      generation: plan.generation,
      revision: plan.revision,
      period: period.record,
      amount: period.amount,
      draft: draft?.revision,
    }),
  );
  const [issue, setIssue] = useState(
    draft?.draft?.input.issueDate ?? plan.today,
  );
  const [notes, setNotes] = useState(draft?.draft?.input.notes ?? '');
  const [dirty, setDirty] = useState(false);
  const [feedback, setFeedback] = useState('');
  const busy = Boolean(request.pending || request.retry);
  const guard = useGuard(dirty, busy);
  const origin = draft?.draft?.input.origin;
  const matching =
    !draftId ||
    (draft?.state === 'draft' &&
      origin?.kind === 'recurring' &&
      origin.planId === plan.id &&
      origin.periodIndex === period.index);
  const current = JSON.stringify({
    generation: plan.generation,
    revision: plan.revision,
    period: period.record,
    amount: period.amount,
    draft: draft?.revision,
  });
  const allowed =
    fresh &&
    baseline === current &&
    plan.generation === data.settings.generation &&
    matching &&
    !period.invoice &&
    period.state !== 'cancelled' &&
    !plan.customer.archivedAt &&
    (draftId || !period.draftId);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!allowed || busy) return;
    setFeedback('');
    try {
      civilDate(issue);
    } catch (error) {
      setFeedback(
        error instanceof DomainError ? error.message : ledgerMessage(error),
      );
      return;
    }
    const input = {
      ...workspaceCommand(data),
      planId: plan.id,
      index: period.index,
      expectedRevision: plan.revision,
      period: period.record,
      issueDate: issue,
      notes: notes.trim() || undefined,
      record:
        draftId && draft
          ? { id: draftId, expectedRevision: draft.revision }
          : undefined,
    };
    request.submit(async () => {
      const result = await ledger.savePeriodDraft(input);
      return () => {
        guard.leaveRef.current = true;
        void navigate('/invoices/' + result.id, { replace: true });
      };
    });
  }
  return (
    <div className="max-w-2xl space-y-4">
      {!allowed && (
        <p role="alert">
          This period or draft changed or is unavailable. Return to the billing
          plan and reopen it.
        </p>
      )}
      <form
        className="sheet space-y-4"
        onSubmit={save}
        onChange={() => setDirty(true)}
      >
        <p className="font-semibold [overflow-wrap:anywhere]">
          {plan.schedule.description}
        </p>
        <p>{plan.customerName}</p>
        <p>
          {period.start} – {addDays(period.endExclusive, -1)} · Due{' '}
          {period.dueDate}
        </p>
        <p className="text-xl font-semibold tabular-nums">
          {invoiceMoney(period.amount, period.currency, data.settings.locale)}
        </p>
        {period.state === 'paid' && (
          <p>Already settled. The issued invoice will show zero still due.</p>
        )}
        <fieldset disabled={busy || !allowed} className="space-y-3">
          <label>
            <span className="field-label">Issue date</span>
            <input
              className="control"
              type="date"
              required
              value={issue}
              onChange={(event) => setIssue(event.target.value)}
            />
          </label>
          <label>
            <span className="field-label">Notes (optional)</span>
            <textarea
              className="control"
              maxLength={4096}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </label>
        </fieldset>
        <p className="text-sm text-muted-foreground">
          The period controls the amount and due date. No extra lines or
          discounts.
        </p>
        <button className="button" type="submit" disabled={busy || !allowed}>
          Save period draft
        </button>
        {feedback && <p role="alert">{feedback}</p>}
        <RequestFeedback request={request} />
      </form>
      {guard.dialog}
    </div>
  );
}

type Confirmation =
  | { kind: 'state'; state: PlanState; plan: PlanDetail }
  | { kind: 'price'; plan: PlanDetail }
  | { kind: 'period'; period: PeriodItem; plan: PlanDetail };

function PlanRecord({
  ledger,
  data,
  plan,
  fresh,
  reload,
}: Props & { plan: PlanDetail; fresh: boolean; reload(): void }) {
  const request = useRequest();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [reason, setReason] = useState('');
  const [effective, setEffective] = useState('');
  const [price, setPrice] = useState('');
  const [notice, setNotice] = useState('');
  const busy = Boolean(request.pending || request.retry);
  const allowed =
    fresh && plan.generation === data.settings.generation && !busy;
  const scope = { businessId: data.business.id };
  const money = (amount: string) =>
    invoiceMoney(amount, plan.schedule.currency, data.settings.locale);
  function reconcile(nextState?: PlanState) {
    if (!allowed) return;
    const generation = plan.generation;
    setNotice('');
    request.submit(async () => {
      await ledger.reconcilePlan(scope, plan.id, generation);
      const current = await ledger.planDetail(scope, plan.id);
      if (current.generation !== generation)
        throw new LedgerError('stale_generation');
      return () => {
        reload();
        setNotice('Billing periods reconciled.');
        if (nextState) {
          setReason('');
          setConfirmation({ kind: 'state', state: nextState, plan: current });
        }
      };
    });
  }
  function openPrice() {
    setPrice('');
    setEffective('');
    setConfirmation({ kind: 'price', plan });
  }
  function openPeriod(period: PeriodItem) {
    setReason('');
    setConfirmation({ kind: 'period', period, plan });
  }
  const current = Boolean(
    confirmation &&
    allowed &&
    confirmation.plan.generation === plan.generation &&
    confirmation.plan.revision === plan.revision &&
    confirmation.plan.today === plan.today,
  );
  function confirm() {
    if (!current || !confirmation) return;
    const base = {
      ...workspaceCommand(data),
      id: plan.id,
      expectedRevision: confirmation.plan.revision,
    };
    const chosen = confirmation;
    if (
      chosen.kind === 'state' &&
      chosen.state === 'cancelled' &&
      !reason.trim()
    )
      return;
    if (chosen.kind === 'period' && (!reason.trim() || !chosen.period.record))
      return;
    if (chosen.kind === 'price' && (!effective || !price.trim())) return;
    request.submit(async () => {
      if (chosen.kind === 'state')
        await ledger.changePlanState({
          ...base,
          today: chosen.plan.today,
          state: chosen.state,
          reason: reason.trim() || undefined,
        });
      else if (chosen.kind === 'price')
        await ledger.changePlanPrice({
          ...base,
          today: chosen.plan.today,
          effectiveFrom: effective,
          amount: price.trim(),
        });
      else
        await ledger.cancelPeriod({
          ...base,
          ...chosen.period.record!,
          reason: reason.trim(),
          effectiveDate: chosen.plan.today,
        });
      return () => {
        setConfirmation(undefined);
        setNotice(
          chosen.kind === 'price'
            ? 'Future price saved.'
            : chosen.kind === 'period'
              ? 'Period cancelled.'
              : 'Plan state updated.',
        );
        reload();
      };
    });
  }
  return (
    <div className="space-y-4">
      <div className="sheet space-y-3">
        <h2 className="text-xl font-semibold [overflow-wrap:anywhere]">
          {plan.schedule.description}
        </h2>
        <Link
          className="text-link [overflow-wrap:anywhere]"
          to={'/customers/' + plan.customer.id}
        >
          {plan.customerName}
        </Link>
        <p>
          {plan.state} · {plan.schedule.cadence} · Start {plan.schedule.start}
          {plan.schedule.end
            ? ' · Last eligible start ' + plan.schedule.end
            : ''}
        </p>
        <p>
          Due:{' '}
          {plan.schedule.due.kind === 'end_of_period'
            ? 'Last included day'
            : plan.schedule.cadence === 'weekly'
              ? 'ISO weekday ' + plan.schedule.due.day
              : 'Day ' + plan.schedule.due.day + ' of month (clamped)'}
        </p>
        {plan.needsReconcile && (
          <p role="alert">Some billing periods still need reconciliation.</p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            className="button button-secondary"
            disabled={!allowed}
            onClick={() => reconcile()}
          >
            Reconcile periods
          </button>
          <Link
            className="button button-secondary"
            to={'/receipts/plan/' + plan.id}
          >
            Payments and receipts
          </Link>
          <Link
            className="button button-secondary"
            to={'/invoices/plan/' + plan.id}
          >
            Invoice history
          </Link>
          {plan.state === 'active' && (
            <button
              className="button button-secondary"
              disabled={!allowed}
              onClick={() => reconcile('paused')}
            >
              Pause plan
            </button>
          )}
          {plan.state === 'paused' && (
            <button
              className="button button-secondary"
              disabled={!allowed}
              onClick={() => reconcile('active')}
            >
              Resume plan
            </button>
          )}
          {plan.state !== 'cancelled' && (
            <button
              className="button button-secondary"
              disabled={!allowed}
              onClick={() => reconcile('cancelled')}
            >
              Cancel plan
            </button>
          )}
          {plan.state === 'active' && (
            <button
              className="button button-secondary"
              disabled={!allowed}
              onClick={openPrice}
            >
              Change future price
            </button>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          Pausing or cancelling affects future eligible starts from tomorrow.
          Existing materialised periods remain payable.
        </p>
        {notice && <p role="status">{notice}</p>}
        {!confirmation && <RequestFeedback request={request} />}
      </div>
      <section className="sheet space-y-2">
        <h2 className="font-semibold">Price history</h2>
        <div className="max-h-48 overflow-y-auto">
          {plan.schedule.prices.map((version) => (
            <p
              key={version.effectiveFrom}
              className="flex flex-wrap gap-2 justify-between border-b border-border py-1"
            >
              <span>From {version.effectiveFrom}</span>
              <span className="tabular-nums [overflow-wrap:anywhere]">
                {money(version.amount)}
              </span>
            </p>
          ))}
        </div>
      </section>
      <Periods
        ledger={ledger}
        data={data}
        plan={plan}
        disabled={!allowed}
        cancel={openPeriod}
      />
      {confirmation && (
        <InvoiceDialog
          title={
            confirmation.kind === 'price'
              ? 'Change future price'
              : confirmation.kind === 'period'
                ? 'Cancel billing period?'
                : confirmation.state === 'paused'
                  ? 'Pause billing plan?'
                  : confirmation.state === 'active'
                    ? 'Resume billing plan?'
                    : 'Cancel billing plan?'
          }
          description={
            confirmation.kind === 'price'
              ? 'Choose a future active period start. Materialised periods and existing prices remain unchanged.'
              : confirmation.kind === 'period'
                ? 'This cancels the obligation, not merely its invoice. History is retained.'
                : 'Reconciliation through today has completed. Existing periods stay payable; future starts follow the new state from tomorrow.'
          }
          busy={busy}
          close={() => {
            setConfirmation(undefined);
            request.clearError();
          }}
        >
          <div className="space-y-3">
            {confirmation.kind === 'price' ? (
              <>
                <label>
                  <span className="field-label">Effective period start</span>
                  <input
                    className="control"
                    type="date"
                    min={addDays(plan.today, 1)}
                    value={effective}
                    disabled={busy}
                    onChange={(event) => setEffective(event.target.value)}
                  />
                </label>
                <label>
                  <span className="field-label">New charge per period</span>
                  <input
                    className="control"
                    inputMode="decimal"
                    value={price}
                    disabled={busy}
                    onChange={(event) => setPrice(event.target.value)}
                  />
                </label>
              </>
            ) : (
              <>
                {confirmation.kind === 'period' && (
                  <p>
                    {confirmation.period.start} –{' '}
                    {addDays(confirmation.period.endExclusive, -1)} ·{' '}
                    {money(confirmation.period.amount)}
                  </p>
                )}
                <label>
                  <span className="field-label">
                    Reason
                    {confirmation.kind === 'state' &&
                    confirmation.state !== 'cancelled'
                      ? ' (optional)'
                      : ''}
                  </span>
                  <textarea
                    className="control"
                    maxLength={4096}
                    value={reason}
                    disabled={busy}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </label>
              </>
            )}
            {!current && !busy && (
              <p role="status">
                Waiting for a current plan. Close and reopen if the revision
                changed.
              </p>
            )}
            <button
              className="button"
              disabled={
                !current ||
                (confirmation.kind === 'price'
                  ? !effective || !price.trim()
                  : confirmation.kind === 'period' ||
                      confirmation.state === 'cancelled'
                    ? !reason.trim()
                    : false)
              }
              onClick={confirm}
            >
              Confirm change
            </button>
            <RequestFeedback request={request} />
          </div>
        </InvoiceDialog>
      )}
    </div>
  );
}

function payable(period: PeriodItem) {
  return (
    period.state !== 'paid' &&
    period.state !== 'cancelled' &&
    period.invoice?.state !== 'pending_pdf'
  );
}

function Periods({
  ledger,
  data,
  plan,
  disabled,
  cancel,
}: {
  ledger: RecurringLedger;
  data: LedgerContext;
  plan: PlanDetail;
  disabled: boolean;
  cancel(period: PeriodItem): void;
}) {
  const navigate = useNavigate();
  const [pages, setPages] = useState([0]);
  const [selection, setSelection] = useState<{
    version: string;
    indices: number[];
  }>({ version: '', indices: [] });
  const [attempt, setAttempt] = useState(0);
  const version = data.settings.generation + ':' + data.settings.ledgerRevision;
  const indices = selection.version === version ? selection.indices : [];
  const from = pages.at(-1)!;
  const read = useCallback(() => {
    void version;
    void attempt;
    return ledger.periodPage({ businessId: data.business.id }, plan.id, from);
  }, [ledger, data.business.id, plan.id, from, version, attempt]);
  const { state } = useRead(read);
  const ready = state.kind === 'ready' && !disabled;
  function toggle(index: number, checked: boolean) {
    if (!ready) return;
    if (checked && indices.length >= MAX_SELECTED_PERIODS) return;
    setSelection({
      version,
      indices: checked
        ? [...indices, index]
        : indices.filter((value) => value !== index),
    });
  }
  return (
    <section className="sheet space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Billing periods</h2>
        <button
          className="button"
          disabled={!ready || !indices.length}
          onClick={() =>
            void navigate('/receipts/plan/' + plan.id + '/new', {
              state: { periodIndices: indices },
            })
          }
        >
          Record payment ({indices.length})
        </button>
      </div>
      <p className="text-sm text-muted-foreground">
        Select whole unpaid periods from this plan, including advance payments.
        Up to {MAX_SELECTED_PERIODS} periods per payment. An optional invoice
        does not create another obligation.
      </p>
      {indices.length > 0 && (
        <button
          className="button button-secondary"
          onClick={() => setSelection({ version, indices: [] })}
        >
          Clear selection
        </button>
      )}
      {state.kind === 'loading' && <p role="status">Loading periods…</p>}
      {state.kind === 'error' && (
        <InvoiceReadError
          error={state.error}
          retry={() => setAttempt(attempt + 1)}
        />
      )}
      {state.kind === 'ready' &&
        (state.value.items.length ? (
          <div className="divide-y divide-border">
            {state.value.items.map((period) => (
              <div key={period.index} className="space-y-2 py-3">
                <div className="flex flex-wrap justify-between gap-2">
                  <div className="min-w-0">
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        aria-label={'Select period ' + period.start}
                        checked={indices.includes(period.index)}
                        disabled={
                          !ready ||
                          !payable(period) ||
                          (!indices.includes(period.index) &&
                            indices.length >= MAX_SELECTED_PERIODS)
                        }
                        onChange={(event) =>
                          toggle(period.index, event.target.checked)
                        }
                      />
                      <span className="font-medium">
                        {period.start} – {addDays(period.endExclusive, -1)}
                      </span>
                    </label>
                    <p className="text-sm text-muted-foreground">
                      Due {period.dueDate} · {period.state}
                      {period.record ? '' : ' · Projected'}
                    </p>
                  </div>
                  <p className="font-medium tabular-nums [overflow-wrap:anywhere]">
                    {invoiceMoney(
                      period.amount,
                      period.currency,
                      data.settings.locale,
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {period.invoice ? (
                    <Link
                      className="button button-secondary [overflow-wrap:anywhere]"
                      to={'/invoices/' + period.invoice.id}
                    >
                      {period.invoice.state === 'pending_pdf'
                        ? 'PDF pending: '
                        : ''}
                      {period.invoice.identifier}
                    </Link>
                  ) : period.state !== 'cancelled' &&
                    !plan.customer.archivedAt ? (
                    <Link
                      className="button button-secondary"
                      to={
                        root +
                        '/' +
                        plan.id +
                        '/period/' +
                        period.index +
                        '/draft' +
                        (period.draftId ? '/' + period.draftId : '')
                      }
                    >
                      {period.draftId
                        ? 'Edit period draft'
                        : 'Create invoice draft'}
                    </Link>
                  ) : null}
                  {period.paymentId && (
                    <Link
                      className="button button-secondary"
                      to={'/receipts/' + period.paymentId}
                    >
                      View payment and receipt
                    </Link>
                  )}
                  {period.record && payable(period) && !period.invoice && (
                    <button
                      className="button button-secondary"
                      disabled={!ready}
                      onClick={() => cancel(period)}
                    >
                      Cancel period
                    </button>
                  )}
                </div>
                {period.reason && (
                  <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                    Cancellation: {period.reason}
                  </p>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p>No eligible periods in this part of the calendar.</p>
        ))}
      <div className="flex gap-2">
        {pages.length > 1 && (
          <button
            className="button button-secondary"
            onClick={() => setPages(pages.slice(0, -1))}
          >
            Previous periods
          </button>
        )}
        {state.kind === 'ready' && state.value.nextIndex !== undefined && (
          <button
            className="button button-secondary"
            onClick={() => setPages([...pages, state.value.nextIndex!])}
          >
            Next periods
          </button>
        )}
      </div>
    </section>
  );
}
