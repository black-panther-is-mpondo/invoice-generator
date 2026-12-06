import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { LocalWorkspace } from '@/app/providers/ledger-context';
import type { LedgerContext } from '@/application/ledger';
import { ledgerMessage, workspaceCommand } from '@/application/workspace';
import { ConfirmAction } from '@/components/ui/ConfirmAction';
import {
  documentIdentifier,
  validateSequence,
} from '@/domain/document-identity';
import type { DocumentKind } from '@/domain/document-identity';
import { useBeforeUnload } from '@/features/workspace/FormEditor';
import { useRead } from '@/features/workspace/useRead';
import { useRequest } from '@/features/workspace/useRequest';
import { WorkspaceGate } from '@/features/workspace/WorkspaceGate';
import { SettingsDetail } from './SettingsPages';

function Numbering({
  workspace,
  data,
}: {
  workspace: LocalWorkspace;
  data: LedgerContext;
}) {
  const { timezone } = data.business;
  const [currentYear] = useState(() =>
    new Intl.DateTimeFormat('en', {
      timeZone: timezone,
      year: 'numeric',
      calendar: 'iso8601',
      numberingSystem: 'latn',
    }).format(new Date()),
  );
  const [yearInput, setYearInput] = useState(currentYear);
  const [year, setYear] = useState(Number(currentYear));
  const [error, setError] = useState('');
  const [lockedKinds, setLockedKinds] = useState({
    invoice: false,
    receipt: false,
  });
  const busy = lockedKinds.invoice || lockedKinds.receipt;
  const updateBusy = useCallback((kind: DocumentKind, locked: boolean) => {
    setLockedKinds((current) =>
      current[kind] === locked ? current : { ...current, [kind]: locked },
    );
  }, []);
  return (
    <>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const value = Number(yearInput);
          if (!/^\d{1,4}$/.test(yearInput) || value < 1 || value > 9999) {
            setError('Enter a civil year from 1 to 9999.');
            return;
          }
          setYear(value);
          setError('');
        }}
      >
        <div className="w-36">
          <label htmlFor="numbering-year" className="field-label">
            Civil year
          </label>
          <input
            id="numbering-year"
            className="control"
            inputMode="numeric"
            value={yearInput}
            disabled={busy}
            onChange={(event) => setYearInput(event.target.value)}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'year-error' : undefined}
          />
        </div>
        <button
          type="submit"
          className="button button-secondary"
          disabled={busy}
        >
          View year
        </button>
      </form>
      {error && (
        <p id="year-error" className="text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <SequenceEditor
          key={'invoice' + year}
          workspace={workspace}
          data={data}
          year={year}
          kind="invoice"
          onBusy={updateBusy}
        />
        <SequenceEditor
          key={'receipt' + year}
          workspace={workspace}
          data={data}
          year={year}
          kind="receipt"
          onBusy={updateBusy}
        />
      </div>
    </>
  );
}

function SequenceEditor({
  workspace,
  data,
  year,
  kind,
  onBusy,
}: {
  workspace: LocalWorkspace;
  data: LedgerContext;
  year: number;
  kind: DocumentKind;
  onBusy(kind: DocumentKind, busy: boolean): void;
}) {
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const request = useRequest();
  const [attempt, setAttempt] = useState(0);
  const [desired, setDesired] = useState('');
  const [notice, setNotice] = useState('');
  const { id: businessId } = data.business;
  const { ledgerRevision } = data.settings;
  const read = useCallback(() => {
    // Read again for each committed ledger revision or explicit retry.
    void ledgerRevision;
    void attempt;
    return workspace.ledger
      .sequence({ businessId }, kind, year)
      .then((value) => ({ value }));
  }, [workspace, businessId, kind, year, ledgerRevision, attempt]);
  const { state, previous } = useRead(read);
  const label = kind === 'invoice' ? 'Invoice' : 'Receipt';
  const record = state.kind === 'ready' ? state.value : previous;
  const sequence = record?.value;
  const floor = sequence?.floor ?? 1;
  const next = sequence?.exhausted ? undefined : (sequence?.next ?? 1);
  const parsed = /^\d+$/.test(desired) ? Number(desired) : NaN;
  const valid =
    Number.isSafeInteger(parsed) && parsed > floor && next !== undefined;
  const locked = Boolean(request.pending || request.retry);
  useBeforeUnload(Boolean(desired) || locked);
  useEffect(() => {
    onBusy(kind, locked);
  }, [onBusy, kind, locked]);

  function send(value: number) {
    const input = {
      ...workspaceCommand(data),
      expectedRevision: sequence?.revision ?? -1,
      kind,
      year,
      floor: value,
    };
    setNotice('');
    request.submit(async () => {
      await workspace.ledger.setSequenceFloor(input);
      return () => {
        setAttempt((count) => count + 1);
        setDesired('');
        setNotice(label + ' floor saved.');
        headingRef.current?.focus();
      };
    });
  }

  return (
    <section className="sheet space-y-4" aria-labelledby={id + '-heading'}>
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-lg font-semibold"
        id={id + '-heading'}
      >
        {label}s · {String(year).padStart(4, '0')}
      </h2>
      {state.kind === 'loading' && !record && (
        <p role="status">Reading numbering…</p>
      )}
      {state.kind === 'error' && (
        <div className="space-y-2">
          <p role="alert">{ledgerMessage(state.error)}</p>
          <button
            className="button button-secondary"
            onClick={() => setAttempt((count) => count + 1)}
          >
            Retry reading numbering
          </button>
        </div>
      )}
      {record && (
        <>
          <dl className="grid grid-cols-2 gap-3">
            <div className="rounded-md bg-muted px-3 py-2">
              <dt className="text-muted-foreground">Configured floor</dt>
              <dd className="font-semibold break-all tabular-nums">{floor}</dd>
            </div>
            <div className="rounded-md bg-muted px-3 py-2">
              <dt className="text-muted-foreground">Next available</dt>
              <dd className="font-semibold break-all tabular-nums">
                {next ?? 'Exhausted'}
              </dd>
            </div>
          </dl>
          {next !== undefined && (
            <>
              <p className="text-sm text-muted-foreground">
                Example for Sample Client{' '}
                <code className="block break-all text-foreground">
                  {documentIdentifier({
                    kind,
                    documentDate: String(year).padStart(4, '0') + '-01-01',
                    sequence: next,
                    customerName: 'Sample Client',
                  })}
                </code>
              </p>
              <div>
                <label htmlFor={id} className="field-label">
                  New {kind} floor
                </label>
                <p id={id + '-hint'} className="field-hint">
                  Increase the minimum for this year. The next number can
                  already be higher.
                </p>
                <input
                  id={id}
                  aria-describedby={id + '-hint'}
                  className="control"
                  inputMode="numeric"
                  value={desired}
                  disabled={locked}
                  onChange={(event) => {
                    setDesired(event.target.value);
                    setNotice('');
                  }}
                  aria-invalid={desired !== '' && !valid}
                />
                {desired !== '' && !valid && (
                  <p role="alert" className="mt-1 text-destructive">
                    Enter a whole number above {floor} and at most{' '}
                    {Number.MAX_SAFE_INTEGER}.
                  </p>
                )}
              </div>
              <ConfirmAction
                label={'Raise ' + kind + ' floor'}
                title={'Raise the ' + kind + ' floor?'}
                disabled={!valid || locked || state.kind !== 'ready'}
                confirm={() => send(validateSequence(parsed))}
              >
                Set the {kind} floor to {valid ? parsed : floor} for {year}. It
                can only increase. Existing and previously reserved numbers are
                preserved.
              </ConfirmAction>
            </>
          )}
        </>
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
      {notice && (
        <p role="status" className="text-success">
          {notice}
        </p>
      )}
    </section>
  );
}

export function NumberingPage() {
  return (
    <SettingsDetail
      title="Numbering"
      description="Review the annual invoice and receipt sequences. Viewing a sequence leaves its numbers available."
    >
      <WorkspaceGate>
        {(workspace, data) =>
          data && <Numbering workspace={workspace} data={data} />
        }
      </WorkspaceGate>
    </SettingsDetail>
  );
}
