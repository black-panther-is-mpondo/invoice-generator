import { useEffect, useState } from 'react';
import type {
  DraftLine,
  FrozenCurrency,
  FrozenParties,
  InvoicePayload,
  Scope,
  WorkspaceLedger,
} from '@/application/ledger';
import { exactNumber, invoiceMoney } from '@/application/invoice-editor';
import { addDays } from '@/domain/civil-date';

export interface SummaryContent extends FrozenParties {
  identifier?: string;
  dueDate?: string;
  issueDate?: string;
  currency: FrozenCurrency;
  subtotal?: string;
  discount?: string;
  total?: string;
  lines: readonly (DraftLine & { total?: string })[];
  notes?: string;
  termsLine?: string;
  period?: Omit<NonNullable<InvoicePayload['period']>, 'id'>;
  stage?: InvoicePayload['stage'];
  applied?: string;
  stillDue?: string;
}

function InvoiceLogo({
  ledger,
  businessId,
  id,
}: {
  ledger: WorkspaceLedger;
  businessId: string;
  id: string;
}) {
  const [result, setResult] = useState<{ url: string } | { error: true }>();
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    void ledger.logoOriginal({ businessId }, id).then(
      ({ blob }) => {
        if (!active) return;
        url = URL.createObjectURL(blob);
        setResult({ url });
      },
      () => {
        if (active) setResult({ error: true });
      },
    );
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [ledger, businessId, id]);
  if (result && 'error' in result) return <small>Logo unavailable</small>;
  return result ? (
    <img
      className="mb-3 max-h-14 max-w-28 object-contain"
      src={result.url}
      alt=""
    />
  ) : null;
}

export function InvoiceSummary({
  content,
  ledger,
  scope,
  label,
}: {
  content: SummaryContent | InvoicePayload;
  ledger: WorkspaceLedger;
  scope: Scope;
  label: string;
}) {
  const {
    issuer,
    customer,
    currency,
    locale,
    subtotal,
    discount,
    total,
    period,
    stage,
  } = content;
  const money = (value: string) => invoiceMoney(value, currency, locale);
  return (
    <section aria-label="Invoice document summary" className="invoice-paper">
      <header className="flex flex-wrap justify-between gap-x-4 gap-y-3 border-b-2 border-neutral-900 pb-4">
        <div className="min-w-0">
          {issuer.logoId && (
            <InvoiceLogo
              key={issuer.logoId}
              ledger={ledger}
              businessId={scope.businessId}
              id={issuer.logoId}
            />
          )}
          <p className="text-base font-semibold">{issuer.name}</p>
          {(['descriptor', 'address', 'email', 'phone'] as const).map(
            (field) =>
              issuer[field] && (
                <p className="whitespace-pre-wrap text-neutral-700" key={field}>
                  {issuer[field]}
                </p>
              ),
          )}
        </div>
        <div className="min-w-0">
          <h2 className="text-xl font-semibold">Invoice</h2>
          <p className="text-neutral-700">{content.identifier ?? label}</p>
        </div>
      </header>
      <div className="my-5 grid gap-3 sm:grid-cols-2">
        <div>
          <h3 className="font-semibold">Billed to</h3>
          <p>{customer.name || 'Select a customer'}</p>
          {(['address', 'email', 'phone'] as const).map(
            (field) =>
              customer[field] && (
                <p className="whitespace-pre-wrap text-neutral-700" key={field}>
                  {customer[field]}
                </p>
              ),
          )}
        </div>
        <dl>
          <div>
            <dt className="font-semibold">Issue date</dt>
            <dd>{content.issueDate || '—'}</dd>
          </div>
          <div>
            <dt className="font-semibold">Due date</dt>
            <dd>{content.dueDate || '—'}</dd>
          </div>
        </dl>
      </div>
      {period && (
        <p className="mb-3">
          Billing period {period.start} to {addDays(period.endExclusive, -1)}
        </p>
      )}
      {stage && (
        <div className="mb-3">
          <p>
            {stage.stage === 'deposit'
              ? 'Project deposit'
              : 'Project final balance'}
          </p>
          <p>{stage.description}</p>
          <p>Agreed total {money(stage.agreedTotal)}</p>
          <p>
            Deposit {money(stage.deposit)} (
            {exactNumber(stage.depositPercent, locale)}%)
          </p>
          <p>Final balance {money(stage.final)}</p>
          {stage.depositIdentifier && (
            <p>Deposit invoice {stage.depositIdentifier}</p>
          )}
        </div>
      )}
      <table className="invoice-summary-table">
        <thead>
          <tr>
            <th scope="col">Description</th>
            <th scope="col">Qty</th>
            <th scope="col">Rate</th>
            <th scope="col">Amount</th>
          </tr>
        </thead>
        <tbody>
          {content.lines.map((line, index) => (
            // Positional summary rows are read-only, including immutable snapshots without line UUIDs.
            // eslint-disable-next-line @eslint-react/no-array-index-key
            <tr key={index}>
              <td className="whitespace-pre-wrap">{line.description || '—'}</td>
              <td>
                {line.total === undefined
                  ? line.quantity || '—'
                  : exactNumber(line.quantity, locale)}
              </td>
              <td>
                {line.total === undefined
                  ? line.unitRate
                    ? currency.code + ' ' + line.unitRate
                    : '—'
                  : money(line.unitRate)}
              </td>
              <td>{line.total === undefined ? '—' : money(line.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="mt-4 ml-auto max-w-72 space-y-1 tabular-nums">
        <div className="invoice-total-row">
          <dt>Subtotal</dt>
          <dd>{subtotal === undefined ? '—' : money(subtotal)}</dd>
        </div>
        <div className="invoice-total-row">
          <dt>Discount</dt>
          <dd>{discount === undefined ? '—' : money(discount)}</dd>
        </div>
        <div className="invoice-total-row border-t border-neutral-300 pt-2 text-base font-semibold">
          <dt>Total</dt>
          <dd>{total === undefined ? 'Unavailable' : money(total)}</dd>
        </div>
        {content.applied !== undefined && (
          <div className="invoice-total-row">
            <dt>Applied at issuance</dt>
            <dd>{money(content.applied)}</dd>
          </div>
        )}
        {content.stillDue !== undefined && (
          <div className="invoice-total-row">
            <dt>Due at issuance</dt>
            <dd>{money(content.stillDue)}</dd>
          </div>
        )}
      </dl>
      {issuer.banking && (
        <div className="mt-5 border-t border-neutral-300 pt-3">
          <h3 className="font-semibold">Payment details</h3>
          <p className="whitespace-pre-wrap">{issuer.banking}</p>
        </div>
      )}
      {content.notes && (
        <div className="mt-4">
          <h3 className="font-semibold">Notes</h3>
          <p className="whitespace-pre-wrap">{content.notes}</p>
        </div>
      )}
      {content.termsLine && (
        <div className="mt-4">
          <h3 className="font-semibold">Terms</h3>
          <p className="whitespace-pre-wrap">{content.termsLine}</p>
        </div>
      )}
      {content.footer && (
        <footer className="mt-5 border-t border-neutral-300 pt-3 whitespace-pre-wrap">
          {content.footer}
        </footer>
      )}
    </section>
  );
}
