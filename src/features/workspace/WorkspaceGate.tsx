import { Link } from 'react-router';
import type { ReactNode } from 'react';

import { useWorkspace } from '@/app/providers/ledger-context';
import type { LocalWorkspace } from '@/app/providers/ledger-context';
import { LedgerError } from '@/application/ledger';
import type { LedgerContext } from '@/application/ledger';
import { ledgerMessage } from '@/application/workspace';

export function SetupLink() {
  return (
    <div className="sheet space-y-3">
      <p>Set up your business to start saving records in this browser.</p>
      <Link className="button" to="/settings">
        Go to business setup
      </Link>
    </div>
  );
}

export function WorkspaceGate({
  allowSetup,
  children,
}: {
  allowSetup?: boolean;
  children(
    workspace: LocalWorkspace,
    data: LedgerContext | undefined,
  ): ReactNode;
}) {
  const { status, retry } = useWorkspace();
  if (status.kind === 'loading')
    return (
      <p role="status" className="text-muted-foreground">
        Opening local storage…
      </p>
    );
  const problem = status.kind === 'error' ? status.error : status.issue;
  function recovery(error: unknown) {
    const reload =
      error instanceof LedgerError && error.code === 'reload_required';
    return (
      <div className="sheet space-y-3">
        <p role="alert">{ledgerMessage(error)}</p>
        <button
          className="button button-secondary"
          onClick={reload ? () => window.location.reload() : retry}
        >
          {reload ? 'Reload page' : 'Retry opening local storage'}
        </button>
      </div>
    );
  }
  if (status.kind === 'error') return recovery(problem);
  if (problem instanceof LedgerError && problem.code === 'reload_required')
    return recovery(problem);
  if (!allowSetup && !status.data)
    return problem ? recovery(problem) : <SetupLink />;
  return (
    <>
      {problem && <div className="mb-4">{recovery(problem)}</div>}
      {children(status.workspace, status.data)}
    </>
  );
}
