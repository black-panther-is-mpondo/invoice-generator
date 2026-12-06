import { useCallback, useMemo, useRef, useState } from 'react';
import { useBlocker, useNavigate, useParams } from 'react-router';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import type {
  DraftInput,
  DraftLine,
  DraftTerms,
  Edit,
  InvoiceDetail,
  InvoiceDraftView,
  LedgerContext,
  OperationResult,
  ServiceView,
} from '@/application/ledger';
import {
  draftTermDays,
  evaluateDueDate,
  evaluateInvoice,
  invoiceMoney,
} from '@/application/invoice-editor';
import { ledgerMessage, workspaceCommand } from '@/application/workspace';
import type { InvoicePreview } from '@/application/invoice-issuance';
import type {
  InvoiceWorkspace,
  LocalWorkspace,
} from '@/app/providers/ledger-context';
import { ConfirmAction } from '@/components/ui/ConfirmAction';
import { IconButton } from '@/components/ui/IconButton';
import { getCurrency } from '@/domain/currency';
import { DomainError } from '@/domain/errors';
import { MAX_INVOICE_LINES } from '@/domain/invoice';
import { editableDecimal } from '@/domain/money';
import {
  customerFields,
  currencyField,
  fieldValues,
  optional,
  profile,
  serviceFields,
  serviceInput,
} from '@/features/workspace/fields';
import { FormEditor, useBeforeUnload } from '@/features/workspace/FormEditor';
import { useRead } from '@/features/workspace/useRead';
import { useRequest } from '@/features/workspace/useRequest';
import { InvoiceAccess, InvoicePage, InvoiceReadError } from './InvoicePages';
import { InvoiceDialog } from './InvoiceDialog';
import { InvoicePicker } from './InvoicePicker';
import { InvoiceSummary } from './InvoiceSummary';
import { DraftPdfPreview, useDraftPdf } from './DraftPdfPreview';

type EditorProps = {
  ledger: InvoiceWorkspace;
  workspace: LocalWorkspace;
  data: LedgerContext;
};
type Values = {
  customerId: string;
  currencyCode: string;
  issueDate: string;
  termMode: 'default' | 'days' | 'explicit';
  days: string;
  dueDate: string;
  discountMode: 'none' | 'fixed' | 'percentage';
  discountAmount: string;
  notes: string;
  lines: (DraftLine & { storedId?: string })[];
};
const blankLine = { description: '', quantity: '1', unitRate: '' };
const serviceEditorFields = serviceFields.filter(
  ({ name }) => name !== 'currencyCode',
);

function formValues(
  issueDate: string,
  currency: string,
  draft?: InvoiceDraftView,
): Values {
  const input = draft?.input;
  return {
    customerId: input?.customerId ?? '',
    currencyCode: input?.currencyCode ?? currency,
    issueDate: input?.issueDate ?? issueDate,
    termMode:
      input?.terms?.kind === 'explicit'
        ? 'explicit'
        : input?.terms?.days !== undefined
          ? 'days'
          : 'default',
    days:
      input?.terms?.kind === 'calendar_days' && input.terms.days !== undefined
        ? String(input.terms.days)
        : '',
    dueDate: input?.terms?.kind === 'explicit' ? input.terms.dueDate : '',
    discountMode: input?.discount.kind ?? 'none',
    discountAmount:
      input?.discount.kind !== undefined && input.discount.kind !== 'none'
        ? input.discount.amount
        : '',
    notes: input?.notes ?? '',
    lines: input?.lines.map(({ id, ...line }) => ({
      ...line,
      storedId: id,
    })) ?? [blankLine],
  };
}

function termsOf(values: Values): DraftTerms | undefined {
  if (values.termMode === 'explicit')
    return { kind: 'explicit', dueDate: values.dueDate };
  if (values.termMode === 'days')
    return { kind: 'calendar_days', days: draftTermDays(values.days) };
}

function discountOf({
  discountMode,
  discountAmount,
}: Pick<Values, 'discountMode' | 'discountAmount'>): DraftInput['discount'] {
  return discountMode === 'none'
    ? { kind: 'none' }
    : { kind: discountMode, amount: discountAmount };
}

export default function InvoiceEditorPage() {
  const { id } = useParams();
  return (
    <InvoicePage
      title={id ? 'Edit invoice draft' : 'New invoice'}
      back={{
        label: id ? 'Back to invoice' : 'Back to invoices',
        to: id ? `/invoices/${id}` : '/invoices',
      }}
    >
      <InvoiceAccess>
        {(ledger, workspace, data) => (
          <LoadEditor
            key={id ?? 'new'}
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

function LoadEditor({ id, ...props }: EditorProps & { id?: string }) {
  const { ledger, data } = props;
  const [attempt, setAttempt] = useState(0);
  const { ledgerRevision, generation } = data.settings;
  const { id: businessId, timezone } = data.business;
  const read = useCallback(async () => {
    void attempt;
    void ledgerRevision;
    void generation;
    void timezone;
    const scope = { businessId };
    return id
      ? { invoice: await ledger.invoiceDetail(scope, id), today: '' }
      : { today: await ledger.invoiceToday(scope), invoice: undefined };
  }, [ledger, id, businessId, timezone, attempt, ledgerRevision, generation]);
  const { state, previous } = useRead(read);
  const snapshot = state.kind === 'ready' ? state.value : previous;
  const editable =
    snapshot &&
    (!snapshot.invoice ||
      (snapshot.invoice.draft &&
        ['standard', 'ad_hoc'].includes(snapshot.invoice.origin)));
  const [started, setStarted] = useState(false);
  if (editable && !started) setStarted(true);
  if (snapshot && !editable && !started) {
    return <p>This invoice is available as read-only history.</p>;
  }
  return (
    <>
      {state.kind === 'error' && (
        <InvoiceReadError
          error={state.error}
          retry={() => setAttempt(attempt + 1)}
        />
      )}
      {!snapshot && state.kind === 'loading' && (
        <p role="status">Loading invoice editor…</p>
      )}
      {snapshot && (
        <DraftEditor
          {...props}
          initial={snapshot}
          fresh={state.kind === 'ready'}
        />
      )}
    </>
  );
}

function DraftEditor({
  ledger,
  workspace,
  data,
  initial,
  fresh,
}: EditorProps & {
  initial: { today: string; invoice?: InvoiceDetail };
  fresh: boolean;
}) {
  const navigate = useNavigate();
  const request = useRequest();
  const [baseline, setBaseline] = useState({
    generation: data.settings.generation,
    invoice: initial.invoice,
  });
  const [pane, setPane] = useState<'edit' | 'preview'>('edit');
  const [picker, setPicker] = useState<'customer' | number>();
  const [feedback, setFeedback] = useState('');
  const [pdfRequest, setPdfRequest] = useState<{
    content: InvoicePreview;
    key: string;
  }>();
  const savedNavigationRef = useRef(false);
  const {
    register,
    control,
    setValue,
    setFocus,
    getValues,
    handleSubmit,
    reset,
    formState,
  } = useForm<Values>({
    defaultValues: formValues(
      initial.today,
      data.settings.currencyCode,
      baseline.invoice?.draft,
    ),
    mode: 'onBlur',
  });
  const { fields, append, remove, move } = useFieldArray({
    control,
    name: 'lines',
  });
  const values = useWatch({ control }) as Values;
  const { isDirty, errors } = formState;
  const locked = Boolean(request.pending || request.retry);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !savedNavigationRef.current &&
      (isDirty || locked) &&
      currentLocation.pathname !== nextLocation.pathname,
  );
  useBeforeUnload(isDirty || locked);
  const businessId = data.business.id;
  const { ledgerRevision, generation, locale, termDays } = data.settings;
  const customerId = values.customerId;
  const currencyCode = values.currencyCode;
  const linkedIds = [
    ...new Set(
      values.lines.flatMap(({ serviceId }) => (serviceId ? [serviceId] : [])),
    ),
  ]
    .sort()
    .join(',');
  const loadCustomer = useCallback(() => {
    void ledgerRevision;
    void generation;
    return customerId
      ? workspace.ledger.customer({ businessId }, customerId)
      : Promise.resolve(undefined);
  }, [workspace, businessId, customerId, ledgerRevision, generation]);
  const loadServices = useCallback(async () => {
    void ledgerRevision;
    void generation;
    const ids = linkedIds ? linkedIds.split(',') : [];
    const records = new Map<string, ServiceView>();
    for (let start = 0; start < ids.length; start += 25) {
      await Promise.all(
        ids.slice(start, start + 25).map(async (id) => {
          records.set(id, await workspace.ledger.service({ businessId }, id));
        }),
      );
    }
    return records;
  }, [workspace, businessId, linkedIds, ledgerRevision, generation]);
  const customerRead = useRead(loadCustomer).state;
  const servicesRead = useRead(loadServices).state;
  const customer =
    customerRead.kind === 'ready' ? customerRead.value : undefined;
  const customerPage = useCallback(
    (query: Parameters<typeof workspace.ledger.listCustomers>[1]) => {
      void ledgerRevision;
      return workspace.ledger.listCustomers({ businessId }, query);
    },
    [workspace, businessId, ledgerRevision],
  );
  const servicePage = useCallback(
    (query: Parameters<typeof workspace.ledger.listServices>[1]) => {
      void ledgerRevision;
      return workspace.ledger.listServices(
        { businessId },
        { ...query, currencyCode },
      );
    },
    [workspace, businessId, currencyCode, ledgerRevision],
  );
  const { lines, discountMode, discountAmount } = values;
  const math = useMemo(
    () =>
      evaluateInvoice({
        currencyCode,
        lines,
        discount: discountOf({ discountMode, discountAmount }),
      }),
    [currencyCode, lines, discountMode, discountAmount],
  );
  const due =
    values.termMode === 'days' && draftTermDays(values.days) === undefined
      ? {
          error: new DomainError(
            'date_range',
            'terms.days',
            'Enter a valid number of calendar days.',
          ),
        }
      : evaluateDueDate(values.issueDate, termsOf(values), termDays);
  const currency = getCurrency(currencyCode);
  const obsolete =
    baseline.generation !== generation ||
    baseline.invoice?.revision !== initial.invoice?.revision;
  const options = currencyField.options;
  const relatedProblem = (serviceId?: string) => {
    if (!serviceId || servicesRead.kind === 'loading') return undefined;
    if (servicesRead.kind === 'error')
      return 'Could not verify this service. Detach it or choose a replacement.';
    const service = servicesRead.value.get(serviceId);
    if (!service || service.archivedAt)
      return 'This service is unavailable or archived. Detach it or choose a replacement.';
    if (service.currencyCode !== currencyCode)
      return 'This service uses another currency. Detach it or choose a replacement.';
  };
  function amountError(value: string, field: 'quantity' | 'unitRate') {
    try {
      editableDecimal(
        value,
        field === 'quantity' ? 'positive' : 'nonnegative',
        field,
      );
      return true;
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      return field === 'quantity'
        ? 'Enter a positive decimal with up to 18 whole digits and six decimal places.'
        : 'Enter a nonnegative decimal with up to 18 whole digits and six decimal places.';
    }
  }
  function chooseCustomer(id: string) {
    setValue('customerId', id, { shouldDirty: true, shouldValidate: true });
    setPicker(undefined);
  }
  function chooseService(
    service: Pick<ServiceView, 'id' | 'unitRate' | 'description'>,
    index: number,
  ) {
    setValue(`lines.${index}.serviceId`, service.id, { shouldDirty: true });
    setValue(`lines.${index}.description`, service.description, {
      shouldDirty: true,
      shouldValidate: true,
    });
    setValue(`lines.${index}.unitRate`, service.unitRate, {
      shouldDirty: true,
      shouldValidate: true,
    });
    setPicker(undefined);
  }
  function submit(submitted: Values) {
    if (locked || obsolete || !fresh) return;
    const amounts = evaluateInvoice({
      ...submitted,
      discount: discountOf(submitted),
    });
    if (
      !amounts.calculation ||
      !due.date ||
      !customer ||
      customer.archivedAt ||
      (linkedIds &&
        (servicesRead.kind !== 'ready' ||
          submitted.lines.some(({ serviceId }) => relatedProblem(serviceId))))
    ) {
      setFeedback('Resolve the invoice validation messages before saving.');
      return;
    }
    setFeedback('');
    const confirmed = baseline.invoice;
    const input: Edit<DraftInput> = {
      ...workspaceCommand(data),
      record: confirmed
        ? { id: confirmed.id, expectedRevision: confirmed.revision }
        : undefined,
      value: {
        customerId: submitted.customerId,
        currencyCode: submitted.currencyCode,
        origin: confirmed?.draft?.input.origin ?? { kind: 'standard' },
        issueDate: submitted.issueDate,
        terms: termsOf(submitted),
        discount: discountOf(submitted),
        notes: optional(submitted.notes),
        lines: submitted.lines.map(
          ({ storedId, description, serviceId, ...line }) => ({
            ...line,
            id: storedId || undefined,
            serviceId: serviceId || undefined,
            description: description.trim(),
          }),
        ),
      },
    };
    request.submit(async () => {
      const saved = await ledger.saveDraft(input);
      return () => {
        savedNavigationRef.current = true;
        reset(submitted);
        void navigate(`/invoices/${saved.id}`, {
          replace: true,
          state: { invoiceNotice: 'Draft saved.' },
        });
      };
    });
  }
  const totals = math.calculation;
  const previewLines = values.lines.map(
    ({ description, quantity, unitRate }, index) => ({
      description,
      quantity,
      unitRate,
      ...totals?.lines[index],
    }),
  );
  const pdfContent: InvoicePreview | undefined =
    fresh &&
    !obsolete &&
    customer &&
    !customer.archivedAt &&
    currency &&
    due.date &&
    totals &&
    lines.every((line) => line.description.trim())
      ? {
          issuer: data.business,
          customer,
          locale,
          footer: data.settings.footer,
          termsLine: data.settings.termsLine,
          notes: optional(values.notes) ?? data.settings.notes,
          issueDate: values.issueDate,
          dueDate: due.date,
          currency,
          subtotal: totals.subtotal,
          discount: totals.discount,
          total: totals.total,
          lines: lines.map((line, index) => ({
            ...line,
            ...totals.lines[index]!,
          })),
        }
      : undefined;
  const pdfKey = pdfContent
    ? JSON.stringify([generation, ledgerRevision, pdfContent])
    : undefined;
  const readPdf = useCallback(() => {
    void pdfKey;
    return ledger.previewPdf({ businessId }, pdfRequest!.content);
  }, [businessId, ledger, pdfKey, pdfRequest]);
  const previewActive = Boolean(pdfRequest && pdfRequest.key === pdfKey);
  const pdf = useDraftPdf(previewActive ? readPdf : undefined);
  const dateError = due.error?.message;
  const setLineFocus = (index: number) =>
    requestAnimationFrame(() => setFocus(`lines.${index}.description`));
  return (
    <>
      <div
        className="mb-4 flex gap-2 lg:hidden"
        aria-label="Invoice editor view"
        role="group"
      >
        <button
          type="button"
          className={`button ${pane === 'edit' ? '' : 'button-secondary'}`}
          aria-pressed={pane === 'edit'}
          aria-controls="invoice-editor"
          onClick={() => setPane('edit')}
        >
          Edit
        </button>
        <button
          type="button"
          className={`button ${pane === 'preview' ? '' : 'button-secondary'}`}
          aria-pressed={pane === 'preview'}
          aria-controls="invoice-preview"
          onClick={() => setPane('preview')}
        >
          Preview
        </button>
      </div>
      <div className="invoice-editor-layout">
        <form
          id="invoice-editor"
          className={`min-w-0 space-y-4 ${pane !== 'edit' ? 'hidden lg:block' : ''}`}
          noValidate
          onSubmit={handleSubmit(submit, () =>
            setFeedback(
              'Resolve the invoice validation messages before saving.',
            ),
          )}
        >
          <fieldset
            className="sheet grid gap-4 sm:grid-cols-2"
            disabled={locked}
          >
            <div className="min-w-0 sm:col-span-2">
              <span className="field-label">Customer</span>
              <input
                type="hidden"
                {...register('customerId', {
                  required: 'Choose an active customer.',
                })}
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="button button-secondary"
                  aria-describedby={
                    errors.customerId || customer?.archivedAt
                      ? 'invoice-customer-error'
                      : undefined
                  }
                  onClick={() => setPicker('customer')}
                >
                  {customerId ? 'Change customer' : 'Choose customer'}
                </button>
                {customer && (
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {customer.name}
                  </span>
                )}
              </div>
              {(errors.customerId ||
                customer?.archivedAt ||
                customerRead.kind === 'error') && (
                <p
                  id="invoice-customer-error"
                  className="mt-2 text-destructive"
                >
                  {customer?.archivedAt
                    ? 'This customer is archived. Choose an active customer to save.'
                    : customerRead.kind === 'error'
                      ? ledgerMessage(customerRead.error)
                      : errors.customerId?.message}
                </p>
              )}
            </div>
            <label className="min-w-0">
              <span className="field-label">Currency</span>
              <select className="control" {...register('currencyCode')}>
                {options?.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              <span className="field-label">Issue date</span>
              <input
                className="control"
                type="date"
                min="0001-01-01"
                max="9999-12-31"
                {...register('issueDate')}
                aria-describedby="invoice-due-result"
              />
            </label>
            <label className="min-w-0">
              <span className="field-label">Payment terms</span>
              <select className="control" {...register('termMode')}>
                <option value="default">
                  Business default ({termDays} days)
                </option>
                <option value="days">Custom calendar days</option>
                <option value="explicit">Fixed due date</option>
              </select>
            </label>
            {values.termMode === 'days' && (
              <label className="min-w-0">
                <span className="field-label">Calendar days</span>
                <input
                  className="control"
                  inputMode="numeric"
                  {...register('days')}
                  aria-describedby="invoice-due-result"
                />
              </label>
            )}
            {values.termMode === 'explicit' && (
              <label className="min-w-0">
                <span className="field-label">Fixed due date</span>
                <input
                  className="control"
                  type="date"
                  min="0001-01-01"
                  max="9999-12-31"
                  {...register('dueDate')}
                  aria-describedby="invoice-due-result"
                />
              </label>
            )}
            <p
              id="invoice-due-result"
              className={`sm:col-span-2 ${dateError ? 'text-destructive' : 'text-muted-foreground'}`}
            >
              {dateError || `Effective due date ${due.date}`}
            </p>
          </fieldset>
          <fieldset className="sheet space-y-4" disabled={locked}>
            <h2 className="text-base font-semibold">Line items</h2>
            {fields.map((field, index) => {
              const line = values.lines[index];
              const problem = relatedProblem(line?.serviceId);
              const lineError = errors.lines?.[index];
              const liveError = (name: string) =>
                math.error?.field === `lines[${index}].${name}`
                  ? math.error.message
                  : undefined;
              const quantityError =
                lineError?.quantity?.message ||
                (line?.quantity && liveError('quantity'));
              const rateError =
                lineError?.unitRate?.message ||
                (line?.unitRate && liveError('unitRate'));
              return (
                <div
                  className="space-y-3 border-t border-border pt-3"
                  key={field.id}
                >
                  <input
                    type="hidden"
                    {...register(`lines.${index}.storedId`)}
                  />
                  <input
                    type="hidden"
                    {...register(`lines.${index}.serviceId`)}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-medium">Line {index + 1}</span>
                    <div className="flex gap-1">
                      <IconButton
                        aria-label={`Move line ${index + 1} up`}
                        disabled={index === 0}
                        onClick={() => {
                          move(index, index - 1);
                          setLineFocus(index - 1);
                        }}
                      >
                        <ArrowUp aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        aria-label={`Move line ${index + 1} down`}
                        disabled={index + 1 === fields.length}
                        onClick={() => {
                          move(index, index + 1);
                          setLineFocus(index + 1);
                        }}
                      >
                        <ArrowDown aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        aria-label={`Remove line ${index + 1}`}
                        disabled={fields.length === 1}
                        onClick={() => {
                          remove(index);
                          setLineFocus(Math.min(index, fields.length - 2));
                        }}
                      >
                        <Trash2 aria-hidden="true" />
                      </IconButton>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() => setPicker(index)}
                      aria-label={`Choose service for line ${index + 1}`}
                    >
                      {line?.serviceId ? 'Replace service' : 'Choose service'}
                    </button>
                    {line?.serviceId && (
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => {
                          setValue(`lines.${index}.serviceId`, '', {
                            shouldDirty: true,
                          });
                          setLineFocus(index);
                        }}
                      >
                        Detach service
                      </button>
                    )}
                    {line?.serviceId && !problem && (
                      <span className="text-muted-foreground">
                        Linked service
                      </span>
                    )}
                  </div>
                  {problem && (
                    <p className="text-destructive" role="alert">
                      {problem} Your line values are preserved.
                    </p>
                  )}
                  <label>
                    <span className="field-label">
                      Description{' '}
                      <span className="sr-only">for line {index + 1}</span>
                    </span>
                    <textarea
                      className="control"
                      rows={2}
                      maxLength={4096}
                      {...register(`lines.${index}.description`, {
                        validate: (value) =>
                          Boolean(value.trim()) || 'Enter a description.',
                      })}
                      aria-invalid={Boolean(lineError?.description)}
                      aria-describedby={
                        lineError?.description
                          ? `line-${index}-description`
                          : undefined
                      }
                    />
                  </label>
                  {lineError?.description && (
                    <p
                      id={`line-${index}-description`}
                      className="text-destructive"
                    >
                      {lineError.description.message}
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <label className="min-w-0">
                      <span className="field-label">
                        Quantity{' '}
                        <span className="sr-only">for line {index + 1}</span>
                      </span>
                      <input
                        className="control"
                        inputMode="decimal"
                        autoComplete="off"
                        {...register(`lines.${index}.quantity`, {
                          validate: (value) => amountError(value, 'quantity'),
                        })}
                        aria-invalid={Boolean(quantityError)}
                        aria-describedby={
                          quantityError ? `line-${index}-quantity` : undefined
                        }
                      />
                      {quantityError && (
                        <span
                          id={`line-${index}-quantity`}
                          className="mt-1 block text-destructive"
                        >
                          {quantityError}
                        </span>
                      )}
                    </label>
                    <label className="min-w-0">
                      <span className="field-label">
                        Unit rate{' '}
                        <span className="sr-only">for line {index + 1}</span>
                      </span>
                      <input
                        className="control"
                        inputMode="decimal"
                        autoComplete="off"
                        {...register(`lines.${index}.unitRate`, {
                          validate: (value) => amountError(value, 'unitRate'),
                        })}
                        aria-invalid={Boolean(rateError)}
                        aria-describedby={
                          rateError ? `line-${index}-rate` : undefined
                        }
                      />
                      {rateError && (
                        <span
                          id={`line-${index}-rate`}
                          className="mt-1 block text-destructive"
                        >
                          {rateError}
                        </span>
                      )}
                    </label>
                  </div>
                  {liveError('total') && (
                    <p className="text-destructive">{liveError('total')}</p>
                  )}
                </div>
              );
            })}
            <button
              className="button button-secondary"
              type="button"
              disabled={fields.length >= MAX_INVOICE_LINES}
              onClick={() =>
                append(blankLine, {
                  focusName: `lines.${fields.length}.description`,
                })
              }
            >
              <Plus className="size-4" aria-hidden="true" /> Add line
            </button>
          </fieldset>
          <fieldset
            className="sheet grid gap-4 sm:grid-cols-2"
            disabled={locked}
          >
            <label className="min-w-0">
              <span className="field-label">Discount</span>
              <select className="control" {...register('discountMode')}>
                <option value="none">None</option>
                <option value="fixed">Fixed amount</option>
                <option value="percentage">Percentage</option>
              </select>
            </label>
            {values.discountMode !== 'none' && (
              <label className="min-w-0">
                <span className="field-label">
                  {values.discountMode === 'fixed'
                    ? 'Discount amount'
                    : 'Discount percentage'}
                </span>
                <input
                  className="control"
                  inputMode="decimal"
                  {...register('discountAmount')}
                  aria-describedby="invoice-calculation"
                />
              </label>
            )}
            <label className="min-w-0 sm:col-span-2">
              <span className="field-label">Notes (optional)</span>
              <textarea
                className="control"
                rows={3}
                maxLength={4096}
                {...register('notes')}
                aria-describedby="invoice-notes-hint"
              />
              <span
                className="mt-1 block text-muted-foreground"
                id="invoice-notes-hint"
              >
                Leave blank to use the current business default notes.
              </span>
            </label>
          </fieldset>
          <div className="space-y-3">
            <p
              className="font-medium tabular-nums [overflow-wrap:anywhere]"
              id="invoice-calculation"
            >
              {totals
                ? `Total ${invoiceMoney(totals.total, currency, locale)}`
                : `Totals unavailable. ${math.error?.message ?? ''}`}
            </p>
            {obsolete && (
              <div className="space-y-2">
                <p role="status">
                  A newer invoice or ledger version is available. Your edits are
                  still here.
                </p>
                {initial.invoice && !initial.invoice.draft ? (
                  <p>
                    This invoice is now numbered. Return to its history to
                    review it.
                  </p>
                ) : (
                  <ConfirmAction
                    label="Load latest version"
                    title="Replace your current edits?"
                    disabled={locked || !fresh}
                    confirm={() => {
                      setBaseline({ generation, invoice: initial.invoice });
                      reset(
                        formValues(
                          initial.today,
                          data.settings.currencyCode,
                          initial.invoice?.draft,
                        ),
                      );
                      setFeedback('');
                      request.clearError();
                    }}
                  >
                    The editor will open with the latest saved values.
                  </ConfirmAction>
                )}
              </div>
            )}
            {feedback && (
              <p role="alert" className="text-destructive">
                {feedback}
              </p>
            )}
            {request.error && (
              <p role="alert" className="text-destructive">
                {request.error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                className="button"
                disabled={locked || obsolete || !fresh}
                type="submit"
              >
                {request.pending ? 'Saving…' : 'Save draft'}
              </button>
              {request.retry && (
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={request.retry}
                >
                  Retry same save
                </button>
              )}
            </div>
          </div>
        </form>
        <div
          id="invoice-preview"
          className={`min-w-0 ${pane !== 'preview' ? 'hidden lg:block' : ''}`}
        >
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold">Live preview</h2>
            <span className="text-xs text-muted-foreground">
              On-screen summary
            </span>
          </div>
          {pdfContent && pdfKey && (
            <div className="mb-3 space-y-2">
              <button
                className="button button-secondary"
                type="button"
                disabled={previewActive && !pdf?.error}
                onClick={() =>
                  setPdfRequest({ content: pdfContent, key: pdfKey })
                }
              >
                {pdf?.error ? 'Retry preview' : 'Generate draft PDF preview'}
              </button>
              <DraftPdfPreview active={previewActive} result={pdf} />
            </div>
          )}
          <InvoiceSummary
            ledger={workspace.ledger}
            scope={{ businessId }}
            label="Draft"
            content={{
              issuer: data.business,
              customer: customer ?? { id: '', name: '' },
              locale,
              footer: data.settings.footer,
              termsLine: data.settings.termsLine,
              notes: optional(values.notes) ?? data.settings.notes,
              issueDate: values.issueDate,
              dueDate: due.date,
              currency,
              subtotal: totals?.subtotal,
              discount: totals?.discount,
              total: totals?.total,
              lines: previewLines,
            }}
          />
        </div>
      </div>
      {picker === 'customer' && (
        <InvoicePicker
          kind="customer"
          readPage={customerPage}
          choose={(item) => chooseCustomer(item.id)}
          describe={(item) => item.email ?? item.address ?? ''}
          close={() => setPicker(undefined)}
          create={
            <FormEditor<OperationResult>
              fields={customerFields}
              label="Save customer"
              onSaved={({ id }) => chooseCustomer(id)}
              snapshot={{
                version: generation,
                values: fieldValues(customerFields),
                prepare: (values) => {
                  const input = {
                    ...workspaceCommand(data),
                    value: profile(values),
                  };
                  return () => workspace.ledger.saveCustomer(input);
                },
              }}
            />
          }
        />
      )}
      {typeof picker === 'number' && (
        <InvoicePicker
          kind="service"
          readPage={servicePage}
          choose={(item) => chooseService(item, picker)}
          describe={(item) => invoiceMoney(item.unitRate, currency, locale)}
          close={() => setPicker(undefined)}
          create={
            <FormEditor<Pick<ServiceView, 'id' | 'description' | 'unitRate'>>
              fields={serviceEditorFields}
              label="Save service"
              onSaved={(item) => chooseService(item, picker)}
              snapshot={{
                version: generation + currencyCode,
                values: fieldValues(serviceEditorFields),
                prepare: (values) => {
                  const value = serviceInput({
                    ...values,
                    currencyCode: getValues('currencyCode'),
                  });
                  const input = { ...workspaceCommand(data), value };
                  return async () => ({
                    ...value,
                    ...(await workspace.ledger.saveService(input)),
                  });
                },
              }}
            />
          }
        />
      )}
      {blocker.state === 'blocked' && (
        <InvoiceDialog
          title="Leave this invoice?"
          safeLabel="Stay"
          close={blocker.reset}
          description={
            locked
              ? 'A save is in progress or its outcome needs verification. Stay to check the result.'
              : 'Leaving discards the edits in this invoice editor.'
          }
        >
          <button className="button" type="button" onClick={blocker.proceed}>
            Discard and leave
          </button>
        </InvoiceDialog>
      )}
    </>
  );
}
