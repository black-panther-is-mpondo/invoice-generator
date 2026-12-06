import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import type {
  BackupLedger,
  BackupReview,
  Destination,
  NumberingMark,
  RecoveryFloor,
} from '@/application/backup';
import { BACKUP_FILE_LIMIT } from '@/application/backup';
import type { LedgerContext } from '@/application/ledger';
import { LedgerError } from '@/application/ledger';
import { ledgerMessage } from '@/application/workspace';
import type { LocalWorkspace } from '@/app/providers/ledger-context';
import { invoiceMoney } from '@/application/invoice-editor';
import { useRead } from '@/features/workspace/useRead';
import { InvoiceReadError } from '@/features/invoices/InvoicePages';

export function BackupPanel({
  workspace,
  data,
}: {
  workspace: LocalWorkspace;
  data?: LedgerContext;
}) {
  const [attempt, setAttempt] = useState(0);
  const read = useCallback(() => {
    void attempt;
    return workspace.backup();
  }, [workspace, attempt]);
  const { state } = useRead(read);
  if (state.kind === 'loading')
    return <p role="status">Loading backup tools…</p>;
  if (state.kind === 'error')
    return (
      <InvoiceReadError
        error={state.error}
        retry={() => setAttempt((n) => n + 1)}
      />
    );
  return <BackupTools ledger={state.value} data={data} />;
}
function destinationVersion(
  value?: Pick<Destination, 'generation' | 'ledgerRevision'> | null,
) {
  return value ? `${value.generation}:${value.ledgerRevision}` : undefined;
}

function NumberingMarks({
  title,
  rows,
}: {
  title: string;
  rows: readonly NumberingMark[];
}) {
  return (
    <section className="space-y-1">
      <h4 className="font-medium">{title}</h4>
      <div className="max-h-40 overflow-y-auto">
        {rows.length ? (
          rows.map((row) => (
            <p key={row.kind + row.year}>
              {row.kind} {row.year}:{' '}
              {row.exhausted ? 'Exhausted' : 'Next ' + row.next}
            </p>
          ))
        ) : (
          <p>No saved numbering reservations.</p>
        )}
      </div>
    </section>
  );
}
function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function parseFloors(text: string): RecoveryFloor[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = /^(invoice|receipt)\s+(\d{4})\s+([1-9]\d*)$/.exec(line);
      if (
        !match ||
        !Number.isSafeInteger(Number(match[3])) ||
        Number(match[2]) < 1
      )
        throw new Error(
          'Use one line per namespace: invoice 2026 101 (next unused number).',
        );
      return {
        kind: match[1] as RecoveryFloor['kind'],
        year: Number(match[2]),
        floor: Number(match[3]),
      };
    });
}
function BackupTools({
  ledger,
  data,
}: {
  ledger: BackupLedger;
  data?: LedgerContext;
}) {
  const [file, setFile] = useState<File>();
  const [review, setReview] = useState<BackupReview>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [authoritative, setAuthoritative] = useState(false);
  const [floors, setFloors] = useState('');
  const [exported, setExported] = useState<string>();
  const [unlock, setUnlock] = useState(false);
  const current = destinationVersion(data?.settings);
  const numberingLocked = data?.settings.numberingLocked;
  const readNumbering = useCallback(async () => {
    return current && numberingLocked
      ? { version: current, ...(await ledger.numberingReview()) }
      : undefined;
  }, [current, ledger, numberingLocked]);
  const { state: numbering } = useRead(readNumbering);
  const recovery =
    numbering.kind === 'ready' &&
    numbering.value?.version === current &&
    destinationVersion(numbering.value?.destination) === current
      ? numbering.value
      : undefined;
  const fresh = Boolean(
    review &&
    (review.destination
      ? review.destination.generation === data?.settings.generation &&
        review.destination.ledgerRevision === data?.settings.ledgerRevision &&
        !(!data || review.destination.businessId !== data.business.id)
      : !data),
  );
  const canRestore = fresh && confirmed && (!data || exported === current);
  async function run(action: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e) {
      if (e instanceof LedgerError && e.detail === 'restore outcome') {
        setReview(undefined);
        setFile(undefined);
        setExported(undefined);
        setError(
          'Restore status could not be confirmed. Reload the page and check the ledger before starting another restore.',
        );
      } else if (e instanceof LedgerError && e.code === 'scope_mismatch') {
        setError(
          e.detail === 'legacy requires empty storage'
            ? 'Import historical records into empty browser storage.'
            : 'The backup and destination must belong to the same business.',
        );
      } else {
        setError(ledgerMessage(e));
      }
    } finally {
      setPending(false);
    }
  }
  function exportBackup() {
    void run(async () => {
      const result = await ledger.exportBackup();
      download(result.blob, result.filename);
      setExported(destinationVersion(result.destination));
      setNotice(
        'Backup download started. Verify the file was saved in a safe location.',
      );
    });
  }
  function inspect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    setReview(undefined);
    setConfirmed(false);
    setAuthoritative(false);
    setFloors('');
    void run(async () => {
      setReview(await ledger.inspect(file));
      setNotice('Backup validation completed. No records changed.');
    });
  }
  function restore() {
    if (!review || !canRestore) return;
    let values: RecoveryFloor[];
    try {
      values = parseFloors(floors);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    void run(async () => {
      await ledger.restore(review, {
        confirmed: true,
        authoritative,
        floors: values,
      });
      setReview(undefined);
      setFile(undefined);
      // All cached forms and previous generation commands must be discarded.
      window.location.reload();
    });
  }
  function recover() {
    if (!recovery?.destination || !unlock) return;
    const reviewedDestination = recovery.destination;
    let values: RecoveryFloor[];
    try {
      values = parseFloors(floors);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    void run(async () => {
      await ledger.recoverNumbering(reviewedDestination, true, values);
      window.location.reload();
    });
  }
  return (
    <section className="sheet space-y-4" aria-labelledby="backup-heading">
      <h2 id="backup-heading" className="text-lg font-semibold">
        Backup and recovery
      </h2>
      <p className="text-sm text-muted-foreground">
        Private JSON backup with all records, original PDFs and logos. No files
        are sent to a server. Maximum file size:{' '}
        {BACKUP_FILE_LIMIT / (1024 * 1024)} MiB. Keep the download in a secure
        location.
      </p>
      {data && (
        <button className="button" disabled={pending} onClick={exportBackup}>
          Export backup
        </button>
      )}
      <form
        className="space-y-3 border-t border-border pt-4"
        onSubmit={inspect}
      >
        <h3 className="font-semibold">Restore backup</h3>
        <p className="text-sm text-muted-foreground">
          Restore into empty storage or replace a ledger for the same business.
          This is not a merge. Export the current ledger first if it exists.
          Historical migration bundles require explicit customer, project,
          number, receipt-date and original-file mappings. Import them into
          empty storage.
        </p>
        <label className="block">
          <span className="field-label">
            Backup or reviewed legacy migration JSON file
          </span>
          <input
            type="file"
            className="control w-full min-w-0"
            accept=".json,application/json"
            disabled={pending}
            onChange={(event) => {
              setFile(event.target.files?.[0]);
              setReview(undefined);
              setConfirmed(false);
              setAuthoritative(false);
            }}
          />
        </label>
        <button
          className="button button-secondary"
          type="submit"
          disabled={!file || pending}
        >
          Validate and review backup
        </button>
      </form>
      {review && (
        <div className="space-y-3 rounded-md border border-border p-3">
          <h3 className="font-semibold">Restore review</h3>
          <p className="wrap-anywhere">
            Source: {review.summary.businessName} · {review.summary.exportedAt}
          </p>
          <p className="wrap-anywhere">
            Destination:{' '}
            {review.destination?.businessName ?? 'Empty browser storage'}
          </p>
          <dl className="grid gap-2 sm:grid-cols-2">
            {Object.entries(review.summary.counts).map(([name, value]) => (
              <div key={name} className="flex justify-between gap-2">
                <dt>{name.replaceAll('_', ' ')}</dt>
                <dd className="tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p>
            Original assets: {review.summary.assets} · Missing originals:{' '}
            {review.summary.missingOriginals} · Pending documents:{' '}
            {review.summary.pendingDocuments}
          </p>
          {review.summary.totals.map((group) => (
            <div key={group.currency.code + ':' + group.currency.scale}>
              <p className="font-medium">
                {group.currency.code} ({group.currency.scale} decimal places)
              </p>
              <p className="wrap-anywhere">
                Issued invoices:{' '}
                {invoiceMoney(
                  group.invoiced,
                  group.currency,
                  data?.settings.locale ?? 'en-ZA',
                )}
              </p>
              <p className="wrap-anywhere">
                Net payments:{' '}
                {invoiceMoney(
                  group.netPayments,
                  group.currency,
                  data?.settings.locale ?? 'en-ZA',
                )}
              </p>
            </div>
          ))}
          <NumberingMarks
            title="Imported numbering high-water marks"
            rows={review.summary.sequenceFloors}
          />
          {review.destination && (
            <NumberingMarks
              title="Current numbering high-water marks"
              rows={review.destinationFloors}
            />
          )}
          <label className="block">
            <span className="field-label">
              Additional reconciled sequence floors (optional)
            </span>
            <textarea
              className="control"
              rows={3}
              placeholder="invoice 2026 101"
              value={floors}
              disabled={pending}
              onChange={(event) => setFloors(event.target.value)}
            />
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={authoritative}
              disabled={pending}
              onChange={(event) => setAuthoritative(event.target.checked)}
            />
            I verified this is the authoritative latest record set, or
            reconciled all later numbers (including other devices and void
            reservations).
          </label>
          {!authoritative && (
            <p className="text-sm text-muted-foreground">
              You may restore and view records now, but new invoice and receipt
              numbers will remain locked until recovery is confirmed.
            </p>
          )}
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={pending}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            I understand that restoring replaces the destination ledger and
            discards records absent from the backup.
          </label>
          {!fresh && (
            <p role="alert">Destination changed. Validate the file again.</p>
          )}
          {data && exported !== current && (
            <p>Export the current ledger before restoring.</p>
          )}
          <button
            className="button"
            disabled={pending || !canRestore}
            onClick={restore}
          >
            Restore reviewed backup
          </button>
        </div>
      )}
      {data?.settings.numberingLocked && !review && (
        <div className="space-y-3 rounded-md border border-border p-3">
          <h3 className="font-semibold">Recover document numbering</h3>
          <p>
            New numbers are locked. Check all later records and reserved numbers
            across devices before unlocking. Existing originals remain
            available.
          </p>
          {recovery ? (
            <NumberingMarks
              title="Current numbering high-water marks"
              rows={recovery.floors}
            />
          ) : numbering.kind === 'error' ? (
            <p role="alert">{ledgerMessage(numbering.error)}</p>
          ) : (
            <p role="status">Loading numbering records…</p>
          )}
          <label>
            <span className="field-label">
              Reconciled next-number floors (one per line)
            </span>
            <textarea
              className="control"
              rows={3}
              value={floors}
              disabled={pending}
              placeholder="receipt 2026 21"
              onChange={(event) => setFloors(event.target.value)}
            />
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={unlock}
              disabled={pending}
              onChange={(event) => setUnlock(event.target.checked)}
            />
            I have reconciled every affected invoice and receipt numbering
            series and confirm that new numbers will not reuse earlier
            reservations.
          </label>
          <button
            className="button"
            disabled={pending || !unlock || !recovery}
            onClick={recover}
          >
            Unlock numbering
          </button>
        </div>
      )}
      {pending && <p role="status">Processing private records…</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
