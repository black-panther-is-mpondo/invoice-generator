import { useCallback, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import type {
  InvoiceDetail,
  InvoiceReview,
  LedgerContext,
} from '@/application/ledger';
import { LedgerError } from '@/application/ledger';
import { invoicePreview, PdfLayoutError } from '@/application/invoice-issuance';
import type { InvoiceIssuanceResult } from '@/application/invoice-issuance';
import { ledgerMessage, workspaceCommand } from '@/application/workspace';
import type {
  InvoiceWorkspace,
  LocalWorkspace,
} from '@/app/providers/ledger-context';
import { invoiceMoney } from '@/application/invoice-editor';
import { useRead } from '@/features/workspace/useRead';
import { useRequest } from '@/features/workspace/useRequest';
import {
  InvoiceAccess,
  InvoicePage,
  InvoiceReadError,
  InvoiceStatus,
} from './InvoicePages';
import { InvoiceDialog } from './InvoiceDialog';
import { InvoiceSummary } from './InvoiceSummary';
import { DraftPdfPreview, useDraftPdf } from './DraftPdfPreview';

export default function InvoiceDetailPage() {
  const { id = '' } = useParams();
  return (
    <InvoicePage
      title="Invoice details"
      back={{ label: 'Back to invoices', to: '/invoices' }}
    >
      <InvoiceAccess>
        {(ledger, workspace, data) => (
          <Detail
            key={id}
            id={id}
            ledger={ledger}
            workspace={workspace}
            data={data}
          />
        )}
      </InvoiceAccess>
    </InvoicePage>
  );
}

function Detail({
  id,
  ledger,
  workspace,
  data,
}: {
  id: string;
  ledger: InvoiceWorkspace;
  workspace: LocalWorkspace;
  data: LedgerContext;
}) {
  const navigate = useNavigate();
  const reviewButtonRef = useRef<HTMLButtonElement>(null);
  const customerHeadingRef = useRef<HTMLHeadingElement>(null);
  const location = useLocation();
  const incomingNotice: unknown = location.state?.invoiceNotice;
  const [notice, setNotice] = useState(
    typeof incomingNotice === 'string' ? incomingNotice : '',
  );
  const [confirmation, setConfirmation] = useState<{
    invoice: InvoiceDetail;
    date: string;
    timezone: string;
  }>();
  const [reason, setReason] = useState('');
  const [pdfError, setPdfError] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [review, setReview] = useState<{
    result: InvoiceReview;
    generation: string;
  }>();
  const [attempt, setAttempt] = useState(0);
  const request = useRequest();
  const businessId = data.business.id;
  const { generation, ledgerRevision, locale } = data.settings;
  const read = useCallback(async () => {
    void attempt;
    void generation;
    void ledgerRevision;
    const scope = { businessId };
    const invoice = await ledger.invoiceDetail(scope, id);
    const today =
      invoice.state === 'issued' ? await ledger.invoiceToday(scope) : '';
    return { invoice, today };
  }, [attempt, businessId, generation, id, ledger, ledgerRevision]);
  const { state, previous } = useRead(read);
  const view = state.kind === 'ready' ? state.value : previous;
  const confirmedReview = review?.result;
  const readReview = useCallback(() => {
    void ledgerRevision;
    void generation;
    return confirmedReview
      ? ledger.reviewInvoice({ businessId }, confirmedReview.id)
      : Promise.resolve(undefined);
  }, [businessId, confirmedReview, generation, ledger, ledgerRevision]);
  const currentReview = useRead(readReview).state;
  const ready = state.kind === 'ready';
  const locked = Boolean(request.pending || request.retry) || !ready;
  const reviewIsCurrent =
    ready &&
    view?.invoice.state === 'draft' &&
    confirmedReview?.expectedRevision === view.invoice.revision &&
    review?.generation === generation &&
    currentReview.kind === 'ready' &&
    JSON.stringify(currentReview.value) === JSON.stringify(confirmedReview);
  const latestReview =
    currentReview.kind === 'ready' ? currentReview.value : undefined;
  const readPreview = useCallback(() => {
    void previewAttempt;
    const reviewed = latestReview!.review;
    return ledger.previewPdf({ businessId }, invoicePreview(reviewed));
  }, [businessId, latestReview, ledger, previewAttempt]);
  const preview = useDraftPdf(reviewIsCurrent ? readPreview : undefined);
  if (!view)
    return state.kind === 'error' ? (
      <InvoiceReadError
        error={state.error}
        retry={() => setAttempt(attempt + 1)}
      />
    ) : (
      <p role="status">Loading invoice…</p>
    );
  const { invoice, today } = view;
  const { payload, draft, document } = invoice;
  const ordinary = invoice.origin === 'standard' || invoice.origin === 'ad_hoc';
  const stageOrigin = draft?.input.origin;
  const projectId =
    payload?.stage?.projectId ??
    (stageOrigin?.kind === 'deposit' || stageOrigin?.kind === 'final'
      ? stageOrigin.projectId
      : undefined);
  const recurringOrigin = draft?.input.origin;
  const recurringPeriod = payload?.period;
  const planId =
    recurringPeriod?.planId ??
    (recurringOrigin?.kind === 'recurring'
      ? recurringOrigin.planId
      : undefined);
  const periodIndex =
    recurringPeriod?.index ??
    (recurringOrigin?.kind === 'recurring'
      ? recurringOrigin.periodIndex
      : undefined);
  const confirmCurrent =
    confirmation?.invoice.revision === invoice.revision &&
    confirmation.invoice.generation === invoice.generation &&
    generation === invoice.generation &&
    confirmation.timezone === data.business.timezone &&
    confirmation.date === today;
  function openReview() {
    setNotice('');
    setPdfError('');
    setAccepted(false);
    request.submit(async () => {
      const result = await ledger.reviewInvoice({ businessId }, id);
      if (result.expectedRevision !== invoice.revision)
        throw new LedgerError('stale_revision');
      return () => setReview({ result, generation: invoice.generation });
    });
  }
  function finishIssuance(result: InvoiceIssuanceResult) {
    if (result.state === 'reservation_unverified') throw result.error;
    return () => {
      setReview(undefined);
      setAttempt((value) => value + 1);
      if (result.state === 'issued') {
        setNotice('Invoice issued.');
        if ('error' in result) setPdfError(ledgerMessage(result.error));
      } else if (result.state === 'pending_pdf') {
        setPdfError(
          result.error instanceof PdfLayoutError
            ? result.error.message
            : 'The PDF could not be saved. Retry the reserved invoice.',
        );
      }
      requestAnimationFrame(() => customerHeadingRef.current?.focus());
    };
  }
  function issue() {
    if (
      !confirmedReview ||
      !reviewIsCurrent ||
      !preview?.url ||
      !accepted ||
      locked
    )
      return;
    const command = {
      ...workspaceCommand(data),
      ...confirmedReview,
      confirmed: true as const,
    };
    const finaliseId = crypto.randomUUID();
    setPdfError('');
    request.submit(async () =>
      finishIssuance(await ledger.issuance.issue(command, finaliseId)),
    );
  }
  function retryPdf() {
    const command = workspaceCommand(data);
    setPdfError('');
    request.submit(async () =>
      finishIssuance(await ledger.issuance.retryPending(command, id)),
    );
  }
  function duplicate() {
    setNotice('');
    const input = {
      ...workspaceCommand(data),
      expectedRevision: invoice.revision,
      id,
    };
    request.submit(async () => {
      try {
        const copy = await ledger.duplicateDraft(input);
        return () => {
          void navigate(`/invoices/${copy.id}`, {
            state: { invoiceNotice: 'New draft created from this invoice.' },
          });
        };
      } catch (error) {
        if (error instanceof LedgerError && error.code === 'validation')
          throw new LedgerError(
            'validation',
            false,
            'duplicate invoice bounds',
          );
        throw error;
      }
    });
  }
  function download() {
    if (!document) return;
    const scope = { businessId };
    request.submit(async () => {
      const original = await ledger.original(scope, document.id);
      const filename = original.metadata.filename;
      if (
        original.metadata.kind !== 'invoice' ||
        original.metadata.ownerId !== id ||
        original.metadata.sha256 !== document.sha256 ||
        !filename
      ) {
        throw new LedgerError('corrupt_record', false, 'invoice original');
      }
      return () => {
        const url = URL.createObjectURL(original.blob);
        const link = window.document.createElement('a');
        link.href = url;
        link.download = filename;
        window.document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      };
    });
  }
  function confirmCorrection() {
    if (!confirmation || !confirmCurrent || locked || !reason.trim()) return;
    const input = {
      ...workspaceCommand(data),
      expectedRevision: confirmation.invoice.revision,
      id,
      reason: reason.trim(),
    };
    const voiding = confirmation.invoice.state === 'pending_pdf';
    const effectiveDate = confirmation.date;
    request.submit(async () => {
      if (voiding) await ledger.voidInvoice(input);
      else await ledger.cancelInvoice({ ...input, effectiveDate });
      return () => {
        setConfirmation(undefined);
        setNotice(voiding ? 'Reservation voided.' : 'Invoice cancelled.');
        requestAnimationFrame(() => customerHeadingRef.current?.focus());
      };
    });
  }
  return (
    <div className="space-y-4">
      {state.kind === 'error' && (
        <InvoiceReadError
          error={state.error}
          retry={() => setAttempt(attempt + 1)}
        />
      )}
      <div className="sheet space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <h2
              ref={customerHeadingRef}
              tabIndex={-1}
              className="text-lg font-semibold"
            >
              {invoice.customerName}
            </h2>
            {invoice.identifier && (
              <p className="text-sm text-muted-foreground">
                {invoice.identifier}
              </p>
            )}
          </div>
          <InvoiceStatus invoice={invoice} />
        </div>
        <p className="font-medium tabular-nums [overflow-wrap:anywhere]">
          {invoiceMoney(
            invoice.total,
            invoice.currency,
            payload?.locale ?? locale,
          )}
        </p>
        {invoice.reason && (
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {invoice.effectiveDate} · {invoice.reason}
          </p>
        )}
        {!ordinary && (
          <p className="text-muted-foreground">
            This invoice belongs to a{' '}
            {invoice.origin === 'recurring'
              ? 'recurring period'
              : 'project stage'}
            . Its lifecycle is managed with that record.
          </p>
        )}
        {invoice.state === 'pending_pdf' && (
          <p className="text-muted-foreground">
            This number is reserved. The invoice will post when its original PDF
            is committed.
          </p>
        )}
        {invoice.origin !== 'recurring' &&
          invoice.state === 'issued' &&
          invoice.settlement === 'paid' && (
            <p className="text-muted-foreground">
              Reverse the recorded payment before cancelling this invoice. Open
              the payments and receipts workspace to record a correction.
            </p>
          )}
        {invoice.state === 'issued' &&
          (invoice.origin === 'recurring' || invoice.settlement !== 'paid') &&
          today < invoice.issueDate && (
            <p className="text-muted-foreground">
              You can cancel this invoice on or after its issue date.
            </p>
          )}
        {(invoice.state === 'issued' || invoice.state === 'cancelled') &&
          document?.artifact !== 'original' && (
            <p className="text-muted-foreground">
              The original PDF is unavailable.
            </p>
          )}
        <div className="flex flex-wrap gap-2">
          {planId && (
            <Link
              className="button button-secondary"
              to={'/recurring/' + planId}
            >
              View billing plan
            </Link>
          )}
          {draft && planId && periodIndex !== undefined && (
            <Link
              className="button button-secondary"
              to={
                '/recurring/' +
                planId +
                '/period/' +
                periodIndex +
                '/draft/' +
                id
              }
            >
              Edit period draft
            </Link>
          )}
          {invoice.state === 'issued' &&
            planId &&
            periodIndex !== undefined &&
            (invoice.settlement === 'open' ||
              invoice.settlement === 'overdue') &&
            !locked && (
              <Link
                className="button"
                to={'/receipts/plan/' + planId + '/new'}
                state={{ periodIndices: [periodIndex] }}
              >
                Record period payment
              </Link>
            )}
          {projectId && (
            <Link
              className="button button-secondary"
              to={`/invoices/projects/${projectId}`}
            >
              View project
            </Link>
          )}
          {draft && projectId && (
            <Link
              className="button button-secondary"
              to={`/invoices/projects/${projectId}/stage/${invoice.origin}/${id}`}
            >
              Edit stage draft
            </Link>
          )}
          {draft && ordinary && (
            <Link className="button" to={`/invoices/${id}/edit`}>
              Edit draft
            </Link>
          )}
          {draft && (
            <button
              type="button"
              className="button button-secondary"
              disabled={locked}
              onClick={openReview}
              ref={reviewButtonRef}
            >
              Review saved draft
            </button>
          )}
          {(draft?.input.lines.length || payload) && (
            <button
              type="button"
              className="button button-secondary"
              disabled={locked}
              onClick={duplicate}
            >
              Duplicate as draft
            </button>
          )}
          {invoice.state === 'issued' &&
            invoice.origin !== 'recurring' &&
            (invoice.settlement === 'open' ||
              invoice.settlement === 'overdue') &&
            !locked && (
              <Link className="button" to={`/receipts/new/${id}`}>
                Record payment
              </Link>
            )}
          {invoice.settlement === 'paid' && (
            <Link className="button button-secondary" to="/receipts">
              View payments and receipts
            </Link>
          )}
          {(invoice.state === 'issued' || invoice.state === 'cancelled') &&
            document?.artifact === 'original' && (
              <button
                type="button"
                className="button"
                disabled={locked}
                onClick={download}
              >
                Download original PDF
              </button>
            )}
          {invoice.state === 'pending_pdf' && (
            <button
              className="button"
              type="button"
              disabled={locked}
              onClick={retryPdf}
            >
              Retry PDF
            </button>
          )}
          {(invoice.state === 'pending_pdf' ||
            (invoice.state === 'issued' &&
              (invoice.origin === 'recurring' ||
                invoice.settlement !== 'paid') &&
              today >= invoice.issueDate)) && (
            <button
              type="button"
              className="button button-secondary"
              disabled={locked}
              onClick={() => {
                setReason('');
                setNotice('');
                setConfirmation({
                  invoice,
                  date: today,
                  timezone: data.business.timezone,
                });
              }}
            >
              {invoice.state === 'pending_pdf'
                ? 'Void reservation'
                : 'Cancel invoice'}
            </button>
          )}
        </div>
        {notice && (
          <p role="status" className="text-success">
            {notice}
          </p>
        )}
        {pdfError && (
          <p role="alert" className="text-destructive">
            {pdfError}
          </p>
        )}
        {!confirmation && !confirmedReview && request.error && (
          <p role="alert" className="text-destructive">
            {request.error}
          </p>
        )}
        {!confirmation && !confirmedReview && request.retry && (
          <button
            className="button button-secondary"
            type="button"
            onClick={request.retry}
          >
            Retry same request
          </button>
        )}
      </div>
      <div className="max-w-3xl">
        {payload && (
          <InvoiceSummary
            content={payload}
            ledger={workspace.ledger}
            scope={{ businessId }}
            label="Invoice"
          />
        )}
        {draft && ordinary && (
          <InvoiceSummary
            ledger={workspace.ledger}
            scope={{ businessId }}
            label="Draft"
            content={{
              issuer: data.business,
              customer: draft.customer,
              locale,
              footer: data.settings.footer,
              termsLine: data.settings.termsLine,
              notes: draft.input.notes ?? data.settings.notes,
              issueDate: invoice.issueDate,
              dueDate: draft.dueDate,
              currency: invoice.currency,
              subtotal: draft.calculation.subtotal,
              discount: draft.calculation.discount,
              total: draft.calculation.total,
              lines: draft.input.lines.map((line, index) => ({
                ...line,
                ...draft.calculation.lines[index],
              })),
            }}
          />
        )}
      </div>
      {confirmedReview && (
        <InvoiceDialog
          title="Review saved draft"
          description="Confirm the effective terms and document details of this saved draft."
          wide
          close={() => {
            setReview(undefined);
            request.clearError();
          }}
          busy={Boolean(request.pending || request.retry)}
          returnFocusRef={reviewButtonRef}
        >
          <div className="mb-3 space-y-2">
            <p>
              {confirmedReview.review.terms.kind === 'calendar_days'
                ? `${confirmedReview.review.terms.days} calendar days (${confirmedReview.review.revisions.settings === undefined ? 'custom' : 'business default'})`
                : confirmedReview.review.terms.kind === 'explicit'
                  ? 'Fixed due date'
                  : 'Billing period due date'}
            </p>
            <DraftPdfPreview active={reviewIsCurrent} result={preview} />
            {preview?.error && (
              <button
                className="button button-secondary"
                type="button"
                onClick={() => setPreviewAttempt((value) => value + 1)}
              >
                Retry preview
              </button>
            )}
            {(state.kind === 'loading' || currentReview.kind === 'loading') && (
              <p role="status">Checking that the saved review is current…</p>
            )}
            {(state.kind === 'error' ||
              (ready &&
                currentReview.kind !== 'loading' &&
                !reviewIsCurrent)) && (
              <p role="alert">
                Invoice details changed or could not be verified. Close this
                window and open a fresh review.
              </p>
            )}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={reviewIsCurrent && accepted}
                disabled={locked || !preview?.url}
                onChange={(event) => setAccepted(event.target.checked)}
              />
              I’ve reviewed this invoice and approve issuing it.
            </label>
            <button
              className="button"
              type="button"
              onClick={issue}
              disabled={
                locked || !reviewIsCurrent || !preview?.url || !accepted
              }
            >
              Issue invoice
            </button>
            {request.pending && <p role="status">Issuing invoice…</p>}
            {request.error && (
              <p role="alert" className="text-destructive">
                {request.error}
              </p>
            )}
            {request.retry && (
              <button
                className="button button-secondary"
                type="button"
                onClick={request.retry}
              >
                Retry same request
              </button>
            )}
          </div>
          <InvoiceSummary
            ledger={workspace.ledger}
            scope={{ businessId }}
            label="Draft"
            content={{
              ...confirmedReview.review,
              ...confirmedReview.review.content,
            }}
          />
        </InvoiceDialog>
      )}
      {confirmation && (
        <InvoiceDialog
          title={
            confirmation.invoice.state === 'pending_pdf'
              ? 'Void this reservation?'
              : 'Cancel this invoice?'
          }
          description={
            confirmation.invoice.state === 'pending_pdf'
              ? 'The reserved number stays in invoice history and cannot be reused.'
              : `The number and original PDF stay in history. Effective date ${confirmation.date}.${confirmation.invoice.origin === 'recurring' ? ' Cancelling this invoice does not cancel its billing period or reverse any payment.' : ''}`
          }
          close={() => setConfirmation(undefined)}
          safeLabel="Keep invoice"
          busy={Boolean(request.pending || request.retry)}
        >
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              confirmCorrection();
            }}
          >
            <label>
              <span className="field-label">Reason</span>
              <textarea
                className="control"
                required
                value={reason}
                rows={3}
                maxLength={4096}
                disabled={Boolean(request.pending || request.retry)}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            {!confirmCurrent && ready && (
              <p role="alert">
                The invoice or effective date changed. Open a fresh
                confirmation.
              </p>
            )}
            {request.error && (
              <p role="alert" className="text-destructive">
                {request.error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                className="button"
                disabled={locked || !confirmCurrent || !reason.trim()}
              >
                {confirmation.invoice.state === 'pending_pdf'
                  ? 'Void reservation'
                  : 'Cancel invoice'}
              </button>
              {request.retry && (
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={request.retry}
                >
                  Retry same request
                </button>
              )}
            </div>
          </form>
        </InvoiceDialog>
      )}
    </div>
  );
}
