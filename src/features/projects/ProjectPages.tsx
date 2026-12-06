import { useCallback, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import type {
  CustomerView,
  DirectoryQuery,
  DraftTerms,
  InvoiceDetail,
  LedgerContext,
  ProjectInput,
} from '@/application/ledger';
import type {
  ProjectCursor,
  ProjectDetail,
  ProjectLedger,
  ProjectSummary,
  StageDraftRequest,
} from '@/application/project-workspace';
import type { LocalWorkspace } from '@/app/providers/ledger-context';
import type { Stage } from '@/domain/staged-project';
import { calculateStages } from '@/domain/staged-project';
import { getCurrency } from '@/domain/currency';
import { invoiceDueDate } from '@/domain/civil-date';
import { DomainError } from '@/domain/errors';
import { draftTermDays, invoiceMoney } from '@/application/invoice-editor';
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

const root = '/invoices/projects';
type Mode = 'list' | 'new' | 'detail' | 'edit' | 'stage';
type Props = {
  ledger: ProjectLedger;
  workspace: LocalWorkspace;
  data: LedgerContext;
};

export default function ProjectPages({ mode }: { mode: Mode }) {
  const { projectId, stage, draftId } = useParams();
  const title =
    mode === 'list'
      ? 'Projects'
      : mode === 'new'
        ? 'New project'
        : mode === 'edit'
          ? 'Edit project'
          : mode === 'stage'
            ? 'Stage invoice draft'
            : 'Project details';
  return (
    <InvoicePage
      title={title}
      back={{
        label:
          projectId && mode !== 'detail'
            ? 'Back to project'
            : mode === 'list'
              ? 'Back to invoices'
              : 'Back to projects',
        to:
          projectId && mode !== 'detail'
            ? root + '/' + projectId
            : mode === 'list'
              ? '/invoices'
              : root,
      }}
      action={
        mode === 'list' && (
          <Link className="button" to={root + '/new'}>
            New project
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
                  <ProjectList {...props} />
                ) : mode === 'new' ? (
                  <ProjectForm {...props} fresh />
                ) : (
                  <LoadProject
                    key={[projectId, mode, stage, draftId].join('/')}
                    {...props}
                    id={projectId ?? ''}
                    mode={mode}
                    stage={stage}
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
    return workspace.projects();
  }, [workspace, attempt]);
  const { state } = useRead(read);
  if (state.kind === 'error')
    return (
      <InvoiceReadError
        error={state.error}
        retry={() => setAttempt(attempt + 1)}
      />
    );
  if (state.kind === 'loading') return <p role="status">Loading projects…</p>;
  return children({ ledger: state.value, workspace, data });
}

function status(project: ProjectSummary) {
  return project.state === 'cancelled'
    ? 'Cancelled'
    : project.complete
      ? 'Completed'
      : project.state === 'draft'
        ? 'Draft'
        : 'Active';
}

function ProjectList({ ledger, data }: Props) {
  const [prefix, setPrefix] = useState('');
  const [pages, setPages] = useState<{
    version: string;
    cursors: ProjectCursor[];
  }>({ version: '', cursors: [] });
  const [attempt, setAttempt] = useState(0);
  const version = data.settings.generation + ':' + data.settings.ledgerRevision;
  const cursors = pages.version === version ? pages.cursors : undefined;
  const read = useCallback(() => {
    void version;
    void attempt;
    return ledger.listProjects(
      { businessId: data.business.id },
      { prefix, after: cursors?.at(-1) },
    );
  }, [ledger, data.business.id, version, attempt, prefix, cursors]);
  const { state } = useRead(read);
  return (
    <div className="space-y-4">
      <div className="sheet">
        <label>
          <span className="field-label">Search project or customer</span>
          <input
            className="control"
            value={prefix}
            maxLength={65536}
            onChange={(event) => {
              setPrefix(event.target.value);
              setPages({ version, cursors: [] });
            }}
          />
        </label>
      </div>
      {state.kind === 'loading' && <p role="status">Loading projects…</p>}
      {state.kind === 'error' && (
        <InvoiceReadError
          error={state.error}
          retry={() => setAttempt(attempt + 1)}
        />
      )}
      {state.kind === 'ready' &&
        (state.value.items.length ? (
          <div className="sheet divide-y divide-border">
            {state.value.items.map((project) => (
              <div
                key={project.id}
                className="flex flex-wrap items-start justify-between gap-3 py-3"
              >
                <div className="min-w-0">
                  <Link
                    className="text-link font-medium [overflow-wrap:anywhere]"
                    to={root + '/' + project.id}
                  >
                    {project.description}
                  </Link>
                  <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    {project.customerName} · {status(project)}
                  </p>
                </div>
                <p className="font-medium tabular-nums [overflow-wrap:anywhere]">
                  {invoiceMoney(
                    project.terms.agreedTotal,
                    project.terms.currency,
                    data.settings.locale,
                  )}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <div className="sheet">No matching projects.</div>
        ))}
      <div className="flex gap-2">
        {Boolean(cursors?.length) && (
          <button
            className="button button-secondary"
            onClick={() =>
              setPages({ version, cursors: cursors!.slice(0, -1) })
            }
          >
            Previous
          </button>
        )}
        {state.kind === 'ready' && state.value.next && (
          <button
            className="button button-secondary"
            onClick={() =>
              setPages({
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

function LoadProject(
  props: Props & { id: string; mode: Mode; stage?: string; draftId?: string },
) {
  const { ledger, data, id, draftId } = props;
  const [attempt, setAttempt] = useState(0);
  const version = data.settings.generation + ':' + data.settings.ledgerRevision;
  const read = useCallback(async () => {
    void version;
    void attempt;
    const scope = { businessId: data.business.id };
    const project = await ledger.projectDetail(scope, id);
    const draft = draftId
      ? await ledger.invoiceDetail(scope, draftId)
      : undefined;
    return { project, draft };
  }, [ledger, data.business.id, id, draftId, version, attempt]);
  const { state, previous } = useRead(read);
  const value = state.kind === 'ready' ? state.value : previous;
  const fresh = state.kind === 'ready';
  return (
    <>
      {state.kind === 'error' && (
        <InvoiceReadError
          error={state.error}
          retry={() => setAttempt(attempt + 1)}
        />
      )}
      {!value && state.kind === 'loading' && (
        <p role="status">Loading project…</p>
      )}
      {value &&
        (props.mode === 'edit' ? (
          <ProjectForm {...props} project={value.project} fresh={fresh} />
        ) : props.mode === 'stage' ? (
          <StageForm
            {...props}
            project={value.project}
            draft={value.draft}
            stage={props.stage}
            fresh={fresh}
          />
        ) : (
          <ProjectRecord {...props} project={value.project} fresh={fresh} />
        ))}
    </>
  );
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
  const dialog =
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
    ) : null;
  return { leaveRef, dialog };
}

function ProjectForm({
  ledger,
  workspace,
  data,
  project,
  fresh,
}: Props & { project?: ProjectDetail; fresh: boolean }) {
  const navigate = useNavigate();
  const request = useRequest();
  const [baseline] = useState({
    generation: data.settings.generation,
    revision: project?.revision,
  });
  const [customer, setCustomer] = useState<CustomerView | undefined>(
    project?.customer,
  );
  const [description, setDescription] = useState(project?.description ?? '');
  const [currency, setCurrency] = useState(
    project?.terms.currency.code ?? data.settings.currencyCode,
  );
  const [total, setTotal] = useState(project?.terms.agreedTotal ?? '');
  const [percent, setPercent] = useState(project?.terms.depositPercent ?? '50');
  const [picker, setPicker] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [dirty, setDirty] = useState(false);
  const busy = Boolean(request.pending || request.retry);
  const guard = useGuard(dirty, busy);
  const changed =
    baseline.generation !== data.settings.generation ||
    baseline.revision !== project?.revision;
  const allowed =
    fresh &&
    !changed &&
    (!project || (project.state === 'draft' && !project.frozen));
  const readCustomers = useCallback(
    (query: DirectoryQuery) =>
      workspace.ledger.listCustomers({ businessId: data.business.id }, query),
    [workspace, data.business.id],
  );
  let stages: ReturnType<typeof calculateStages> | undefined;
  try {
    stages = calculateStages(
      getCurrency(currency),
      total.trim(),
      percent.trim(),
    );
  } catch {
    /* Incomplete or invalid input. */
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!allowed || busy) return;
    setFeedback('');
    let value: ProjectInput;
    try {
      if (!customer || !description.trim()) {
        setFeedback('Choose a customer and enter a project description.');
        return;
      }
      const exact = calculateStages(
        getCurrency(currency),
        total.trim(),
        percent.trim(),
      );
      value = {
        customerId: customer.id,
        description: description.trim(),
        currencyCode: currency,
        agreedTotal: exact.agreedTotal,
        depositPercent: exact.depositPercent,
      };
    } catch (error) {
      setFeedback(
        error instanceof DomainError ? error.message : ledgerMessage(error),
      );
      return;
    }
    const command = workspaceCommand(data);
    request.submit(async () => {
      const result = project
        ? await ledger.editProject({
            ...command,
            id: project.id,
            expectedRevision: project.revision,
            value,
          })
        : await ledger.createProject({ ...command, value });
      return () => {
        guard.leaveRef.current = true;
        void navigate(root + '/' + result.id, { replace: true });
      };
    });
  }
  return (
    <div className="max-w-2xl space-y-4">
      {!allowed && (
        <p role="alert">
          This project changed or is frozen. Return to its details and reopen
          the form.
        </p>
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
              className="button button-secondary"
              type="button"
              onClick={() => setPicker(true)}
            >
              Choose customer
            </button>
          </div>
          <label>
            <span className="field-label">Project description</span>
            <textarea
              className="control"
              required
              maxLength={4096}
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
            <span className="field-label">Agreed project total</span>
            <input
              className="control"
              inputMode="decimal"
              required
              value={total}
              onChange={(event) => setTotal(event.target.value)}
            />
          </label>
          <label>
            <span className="field-label">Deposit percentage</span>
            <input
              className="control"
              inputMode="decimal"
              required
              value={percent}
              onChange={(event) => setPercent(event.target.value)}
            />
          </label>
        </fieldset>
        {stages ? (
          <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
            <div>
              <p className="text-sm text-muted-foreground">Deposit</p>
              <p className="font-semibold [overflow-wrap:anywhere]">
                {invoiceMoney(
                  stages.deposit,
                  stages.currency,
                  data.settings.locale,
                )}
              </p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Final balance</p>
              <p className="font-semibold [overflow-wrap:anywhere]">
                {invoiceMoney(
                  stages.final,
                  stages.currency,
                  data.settings.locale,
                )}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Enter valid terms to calculate both positive stages.
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          Terms and customer are frozen when the first invoice number is
          reserved.
        </p>
        <button className="button" type="submit" disabled={busy || !allowed}>
          {project ? 'Save project' : 'Create project'}
        </button>
        {feedback && <p role="alert">{feedback}</p>}
        {request.error && <p role="alert">{request.error}</p>}
        {request.retry && (
          <button
            className="button button-secondary"
            type="button"
            onClick={request.retry}
          >
            Retry same request
          </button>
        )}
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
              Create the customer in{' '}
              <Link className="text-link" to="/customers">
                Customers
              </Link>{' '}
              before returning here.
            </p>
          }
        />
      )}
      {guard.dialog}
    </div>
  );
}

function stageName(stage: Stage) {
  return stage === 'deposit' ? 'Deposit' : 'Final balance';
}
function canDraft(project: ProjectDetail, stage: Stage) {
  return (
    project.state !== 'cancelled' &&
    !project[stage] &&
    (stage === 'deposit' || Boolean(project.deposit?.settlement))
  );
}

function StageForm({
  ledger,
  data,
  project,
  draft,
  stage: rawStage,
  draftId,
  fresh,
}: Props & {
  project: ProjectDetail;
  draft?: InvoiceDetail;
  stage?: string;
  draftId?: string;
  fresh: boolean;
}) {
  const navigate = useNavigate();
  const request = useRequest();
  const [baseline] = useState({
    generation: project.generation,
    revision: project.revision,
    draftRevision: draft?.revision,
  });
  const stage =
    rawStage === 'deposit' || rawStage === 'final' ? rawStage : undefined;
  const input = draft?.draft?.input;
  const matching =
    !draftId ||
    Boolean(
      draft?.state === 'draft' &&
      input &&
      (input.origin.kind === 'deposit' || input.origin.kind === 'final') &&
      input.origin.kind === stage &&
      input.origin.projectId === project.id,
    );
  const [issue, setIssue] = useState(input?.issueDate ?? project.today);
  const [mode, setMode] = useState(
    input?.terms?.kind === 'explicit'
      ? 'explicit'
      : input?.terms?.kind === 'calendar_days' && input.terms.days !== undefined
        ? 'days'
        : 'default',
  );
  const [days, setDays] = useState(
    input?.terms?.kind === 'calendar_days'
      ? String(input.terms.days ?? data.settings.termDays)
      : String(data.settings.termDays),
  );
  const [due, setDue] = useState(
    input?.terms?.kind === 'explicit' ? input.terms.dueDate : project.today,
  );
  const [notes, setNotes] = useState(input?.notes ?? '');
  const [feedback, setFeedback] = useState('');
  const [dirty, setDirty] = useState(false);
  const busy = Boolean(request.pending || request.retry);
  const guard = useGuard(dirty, busy);
  const changed =
    baseline.generation !== project.generation ||
    baseline.revision !== project.revision ||
    baseline.draftRevision !== draft?.revision;
  const allowed = Boolean(
    stage &&
    matching &&
    fresh &&
    !changed &&
    canDraft(project, stage) &&
    !project.customer.archivedAt &&
    (draftId ||
      !(stage === 'deposit' ? project.depositDraftId : project.finalDraftId)),
  );
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stage || !allowed || busy) return;
    let terms: DraftTerms | undefined;
    setFeedback('');
    try {
      if (mode === 'explicit') terms = { kind: 'explicit', dueDate: due };
      if (mode === 'days') {
        const count = draftTermDays(days);
        if (count === undefined) {
          setFeedback('Enter valid non-negative calendar days.');
          return;
        }
        terms = { kind: 'calendar_days', days: count };
      }
      invoiceDueDate(
        issue,
        terms?.kind === 'explicit'
          ? terms
          : {
              kind: 'calendar_days',
              days: terms?.days ?? data.settings.termDays,
            },
      );
    } catch (error) {
      setFeedback(
        error instanceof DomainError ? error.message : ledgerMessage(error),
      );
      return;
    }
    const command: StageDraftRequest = {
      ...workspaceCommand(data),
      projectId: project.id,
      expectedRevision: project.revision,
      stage,
      issueDate: issue,
      terms,
      notes: notes.trim() || undefined,
      record:
        draftId && draft
          ? { id: draftId, expectedRevision: draft.revision }
          : undefined,
    };
    request.submit(async () => {
      const saved = await ledger.saveStageDraft(command);
      return () => {
        guard.leaveRef.current = true;
        void navigate('/invoices/' + saved.id, { replace: true });
      };
    });
  }
  if (!stage) return <p role="alert">Unknown project stage.</p>;
  return (
    <div className="max-w-2xl space-y-4">
      {!allowed && (
        <p role="alert">
          This stage cannot be edited or created now. Check the project, its
          current stage and deposit payment.
        </p>
      )}
      <form
        className="sheet space-y-4"
        onSubmit={save}
        onChange={() => setDirty(true)}
      >
        <div>
          <p className="font-semibold [overflow-wrap:anywhere]">
            {stageName(stage)} — {project.description}
          </p>
          <p className="[overflow-wrap:anywhere]">{project.customerName}</p>
          <p className="text-xl font-semibold tabular-nums">
            {invoiceMoney(
              project.terms[stage],
              project.terms.currency,
              data.settings.locale,
            )}
          </p>
          <p className="text-sm text-muted-foreground">
            The project sets the amount. Stage discounts and manual line items
            are not supported.
          </p>
        </div>
        <fieldset disabled={busy || !allowed} className="space-y-4">
          <label>
            <span className="field-label">Issue date</span>
            <input
              className="control"
              type="date"
              value={issue}
              required
              onChange={(event) => setIssue(event.target.value)}
            />
          </label>
          <label>
            <span className="field-label">Payment terms</span>
            <select
              className="control"
              value={mode}
              onChange={(event) => setMode(event.target.value)}
            >
              <option value="default">
                Business default ({data.settings.termDays} days)
              </option>
              <option value="days">Custom calendar days</option>
              <option value="explicit">Fixed due date</option>
            </select>
          </label>
          {mode === 'days' && (
            <label>
              <span className="field-label">Calendar days</span>
              <input
                className="control"
                inputMode="numeric"
                value={days}
                required
                onChange={(event) => setDays(event.target.value)}
              />
            </label>
          )}
          {mode === 'explicit' && (
            <label>
              <span className="field-label">Due date</span>
              <input
                className="control"
                type="date"
                min={issue}
                value={due}
                required
                onChange={(event) => setDue(event.target.value)}
              />
            </label>
          )}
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
        <button className="button" type="submit" disabled={busy || !allowed}>
          Save stage draft
        </button>
        {feedback && <p role="alert">{feedback}</p>}
        {request.error && <p role="alert">{request.error}</p>}
        {request.retry && (
          <button
            className="button button-secondary"
            type="button"
            onClick={request.retry}
          >
            Retry same request
          </button>
        )}
      </form>
      {guard.dialog}
    </div>
  );
}

function ProjectRecord({
  ledger,
  data,
  project,
  fresh,
}: Props & { project: ProjectDetail; fresh: boolean }) {
  const request = useRequest();
  const [cancel, setCancel] = useState<ProjectDetail>();
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const busy = Boolean(request.pending || request.retry);
  const same = project.generation === data.settings.generation;
  const money = (amount: string) =>
    invoiceMoney(amount, project.terms.currency, data.settings.locale);
  const active = project.state !== 'cancelled';
  const cancellationCurrent =
    cancel?.revision === project.revision &&
    cancel.generation === project.generation &&
    cancel.today === project.today;
  function confirm() {
    if (
      !cancel ||
      !reason.trim() ||
      !fresh ||
      !same ||
      busy ||
      !cancellationCurrent
    )
      return;
    const command = {
      ...workspaceCommand(data),
      id: project.id,
      expectedRevision: cancel.revision,
      reason: reason.trim(),
      effectiveDate: cancel.today,
    };
    request.submit(async () => {
      await ledger.cancelProject(command);
      return () => {
        setCancel(undefined);
        setNotice('Project cancelled.');
      };
    });
  }
  return (
    <div className="max-w-4xl space-y-4">
      <div className="sheet space-y-3">
        <h2 className="text-xl font-semibold [overflow-wrap:anywhere]">
          {project.description}
        </h2>
        <Link
          className="text-link [overflow-wrap:anywhere]"
          to={'/customers/' + project.customerId}
        >
          {project.customerName}
        </Link>
        <p>
          {status(project)} ·{' '}
          {project.frozen ? 'Terms frozen' : 'Terms not yet frozen'}
        </p>
        <p className="text-2xl font-semibold tabular-nums [overflow-wrap:anywhere]">
          {money(project.terms.agreedTotal)}
        </p>
        <div className="flex flex-wrap gap-2">
          {!project.frozen && project.state === 'draft' && (
            <Link
              className="button button-secondary"
              to={root + '/' + project.id + '/edit'}
            >
              Edit project
            </Link>
          )}
          <Link
            className="button button-secondary"
            to={'/receipts/project/' + project.id}
          >
            Payments and receipts
          </Link>
          {active && !project.deposit && !project.final && (
            <button
              className="button button-secondary"
              disabled={!fresh || busy || !same}
              onClick={() => {
                setCancel(project);
                setReason('');
              }}
            >
              Cancel project
            </button>
          )}
        </div>
        {project.reason && (
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            Cancelled {project.effectiveDate}: {project.reason}
          </p>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {(['deposit', 'final'] as const).map((stage) => {
          const current = project[stage];
          const draftId =
            stage === 'deposit' ? project.depositDraftId : project.finalDraftId;
          return (
            <section className="sheet space-y-3" key={stage}>
              <h2 className="font-semibold">
                {stageName(stage)}
                {stage === 'deposit'
                  ? ' (' + project.terms.depositPercent + '%)'
                  : ''}
              </h2>
              <p className="text-xl font-semibold tabular-nums [overflow-wrap:anywhere]">
                {money(project.terms[stage])}
              </p>
              {current ? (
                <>
                  <p>
                    {current.settlement
                      ? 'Paid'
                      : current.state === 'pending_pdf'
                        ? 'PDF pending'
                        : 'Issued · unpaid'}
                  </p>
                  <Link
                    className="text-link block [overflow-wrap:anywhere]"
                    to={'/invoices/' + current.invoiceId}
                  >
                    {current.identifier}
                  </Link>
                  {current.paymentId && (
                    <Link
                      className="button button-secondary"
                      to={'/receipts/' + current.paymentId}
                    >
                      View payment and receipt
                    </Link>
                  )}
                </>
              ) : (
                <>
                  <p>{draftId ? 'Draft saved' : 'Not issued'}</p>
                  {canDraft(project, stage) && !project.customer.archivedAt ? (
                    <Link
                      className="button"
                      to={
                        root +
                        '/' +
                        project.id +
                        '/stage/' +
                        stage +
                        (draftId ? '/' + draftId : '')
                      }
                    >
                      {draftId
                        ? 'Edit ' + stageName(stage).toLowerCase() + ' draft'
                        : 'Create ' + stageName(stage).toLowerCase() + ' draft'}
                    </Link>
                  ) : stage === 'final' &&
                    active &&
                    !project.deposit?.settlement ? (
                    <p className="text-sm text-muted-foreground">
                      Issue and fully settle the deposit to unlock the final
                      balance.
                    </p>
                  ) : null}
                </>
              )}
            </section>
          );
        })}
      </div>
      <ProjectHistory ledger={ledger} data={data} id={project.id} />
      {notice && <p role="status">{notice}</p>}
      {!cancel && request.error && <p role="alert">{request.error}</p>}
      {cancel && (
        <InvoiceDialog
          title="Cancel project?"
          description="Resolve all live stage invoices and settlements before cancelling. Existing documents and payment history remain."
          busy={busy}
          close={() => {
            setCancel(undefined);
            request.clearError();
          }}
        >
          <label>
            <span className="field-label">Reason</span>
            <textarea
              className="control"
              maxLength={4096}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={busy}
            />
          </label>
          {fresh && !cancellationCurrent && (
            <p role="alert">
              The project or effective date changed. Open a fresh confirmation.
            </p>
          )}
          <button
            className="button mt-3"
            disabled={
              !reason.trim() || busy || !fresh || !same || !cancellationCurrent
            }
            onClick={confirm}
          >
            Confirm cancellation
          </button>
          {request.error && <p role="alert">{request.error}</p>}
          {request.retry && (
            <button className="button button-secondary" onClick={request.retry}>
              Retry same request
            </button>
          )}
        </InvoiceDialog>
      )}
    </div>
  );
}

function ProjectHistory({
  ledger,
  data,
  id,
}: {
  ledger: ProjectLedger;
  data: LedgerContext;
  id: string;
}) {
  const version = data.settings.generation + ':' + data.settings.ledgerRevision;
  const [page, setPage] = useState<{ version: string; cursors: string[] }>({
    version: '',
    cursors: [],
  });
  const cursors = page.version === version ? page.cursors : undefined;
  const [attempt, setAttempt] = useState(0);
  const read = useCallback(() => {
    void version;
    void attempt;
    return ledger.stageHistory({ businessId: data.business.id }, id, {
      after: cursors?.at(-1),
    });
  }, [ledger, data.business.id, id, version, cursors, attempt]);
  const { state } = useRead(read);
  return (
    <section className="sheet space-y-3">
      <h2 className="font-semibold">Invoice history</h2>
      {state.kind === 'loading' && <p role="status">Loading history…</p>}
      {state.kind === 'error' && (
        <InvoiceReadError
          error={state.error}
          retry={() => setAttempt(attempt + 1)}
        />
      )}
      {state.kind === 'ready' &&
        (state.value.items.length ? (
          <div className="divide-y divide-border">
            {state.value.items.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-start justify-between gap-2 py-2"
              >
                <div className="min-w-0">
                  <Link
                    className="text-link [overflow-wrap:anywhere]"
                    to={'/invoices/' + item.id}
                  >
                    {item.identifier ?? stageName(item.stage) + ' draft'}
                  </Link>
                  <p className="text-sm text-muted-foreground">
                    {stageName(item.stage)} · {item.issueDate} ·{' '}
                    {item.paid
                      ? 'Paid'
                      : item.state === 'pending_pdf'
                        ? 'PDF pending'
                        : item.state}
                  </p>
                </div>
                <p className="tabular-nums [overflow-wrap:anywhere]">
                  {invoiceMoney(
                    item.amount,
                    item.currency,
                    data.settings.locale,
                  )}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p>No stage invoices yet.</p>
        ))}
      <div className="flex gap-2">
        {Boolean(cursors?.length) && (
          <button
            className="button button-secondary"
            onClick={() => setPage({ version, cursors: cursors!.slice(0, -1) })}
          >
            Previous
          </button>
        )}
        {state.kind === 'ready' && state.value.next && (
          <button
            className="button button-secondary"
            onClick={() =>
              setPage({
                version,
                cursors: [...(cursors ?? []), state.value.next!],
              })
            }
          >
            Next
          </button>
        )}
      </div>
    </section>
  );
}
