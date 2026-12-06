import { useCallback, useState } from 'react';
import type {
  Capability,
  LocalWorkspace,
} from '@/app/providers/ledger-context';
import { useRead } from '@/features/workspace/useRead';
import { WorkspaceGate } from '@/features/workspace/WorkspaceGate';
import { SettingsDetail } from './SettingsPages';
import { BackupPanel } from './BackupPanel';

function size(bytes: number | undefined) {
  if (bytes === undefined) return 'Unavailable';
  const mb = bytes / (1024 * 1024);
  return (
    new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(mb) +
    ' MiB'
  );
}

function persistence(status: Capability<boolean>) {
  if (status.status === 'unsupported')
    return 'This browser does not expose persistence status.';
  if (status.status === 'available')
    return status.value
      ? 'Persistent storage granted.'
      : 'Persistent storage is not enabled.';
  return 'Persistence status is currently unavailable.';
}

function StorageDetails({ workspace }: { workspace: LocalWorkspace }) {
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Capability<boolean>>();
  const read = useCallback(
    () => Promise.all([workspace.estimate(), workspace.persisted()]),
    [workspace],
  );
  const { state } = useRead(read);
  return (
    <section className="sheet space-y-4" aria-labelledby="storage-status">
      <h2 id="storage-status" className="text-lg font-semibold">
        Storage status
      </h2>
      {state.kind === 'loading' && (
        <p role="status">Checking browser storage…</p>
      )}
      {state.kind === 'error' && (
        <p role="alert">Browser storage information is unavailable.</p>
      )}
      {state.kind === 'ready' && (
        <>
          <dl className="space-y-2">
            <div>
              <dt className="font-medium">Estimated usage and quota</dt>
              <dd className="text-muted-foreground">
                {state.value[0].status === 'available'
                  ? size(state.value[0].value.usage) +
                    ' used / ' +
                    size(state.value[0].value.quota) +
                    ' quota'
                  : state.value[0].status === 'unsupported'
                    ? 'Browser estimates are unsupported.'
                    : 'Browser estimates are unavailable.'}
              </dd>
            </div>
            <div>
              <dt className="font-medium">Persistence</dt>
              <dd className="text-muted-foreground">
                {persistence(
                  outcome?.status === 'available' ? outcome : state.value[1],
                )}
              </dd>
            </div>
          </dl>
          <p className="text-muted-foreground">
            Estimates cover this origin and can include storage outside the
            ledger.
          </p>
          <button
            className="button button-secondary"
            disabled={
              pending || (outcome?.status === 'available' && outcome.value)
            }
            onClick={() => {
              setPending(true);
              void workspace
                .persist()
                .then(setOutcome)
                .finally(() => setPending(false));
            }}
          >
            {pending ? 'Requesting…' : 'Request persistent storage'}
          </button>
          {outcome && (
            <p role="status">
              {outcome.status === 'available'
                ? outcome.value
                  ? 'The browser granted persistence.'
                  : 'The browser did not grant persistence.'
                : outcome.status === 'unsupported'
                  ? 'This browser does not support persistence requests.'
                  : 'The persistence request was unavailable.'}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function StoragePage() {
  return (
    <SettingsDetail
      title="Local storage"
      description="Understand where this browser stores your business data and what can affect access."
    >
      <section
        className="sheet space-y-3 leading-6 text-muted-foreground"
        aria-labelledby="local-data-heading"
      >
        <h2
          id="local-data-heading"
          className="text-lg font-semibold text-foreground"
        >
          Where your data lives
        </h2>
        <p>
          Your ledger stays in this browser profile on this device at{' '}
          <span className="break-all">{window.location.origin}</span>. A
          different profile or origin has separate storage. Private browsing,
          clearing site data, browser eviction or device loss can remove your
          records.
        </p>
        <p>
          The app does not provide application-level encryption. Persistent
          storage may help prevent eviction. Keep independent backups of
          important records.
        </p>
        <p>
          Export a private backup regularly and keep it separately from this
          device. Backups include original PDFs and business data. They are not
          encrypted.
        </p>
      </section>
      <WorkspaceGate allowSetup>
        {(workspace, data) => (
          <>
            <StorageDetails workspace={workspace} />
            <BackupPanel workspace={workspace} data={data} />
          </>
        )}
      </WorkspaceGate>
    </SettingsDetail>
  );
}
