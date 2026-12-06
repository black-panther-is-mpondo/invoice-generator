import { useEffect, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';

import { LedgerError } from '@/application/ledger';
import { WorkspaceContext } from './ledger-context';
import type {
  LedgerStatus,
  LocalWorkspace,
  WorkspaceFactory,
} from './ledger-context';

export function LedgerProvider({
  children,
  factory,
}: PropsWithChildren<{ factory?: WorkspaceFactory }>) {
  const [status, setStatus] = useState<LedgerStatus>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const retryRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    let active = true;
    let reloadRequired = false;
    let workspace: LocalWorkspace | undefined;
    let opening: Promise<void> | undefined;
    let unsubscribe: (() => void) | undefined;
    let reading = 0;
    let observedGeneration: string | undefined;
    let reconciliationIssue: unknown;
    let reconciling = false;

    function fail(error: unknown) {
      if (active && !reloadRequired) {
        setStatus((previous) =>
          previous.kind === 'open' && previous.workspace === workspace
            ? { ...previous, issue: error }
            : { kind: 'error', error },
        );
      }
    }

    async function refresh() {
      if (!active || reloadRequired || !workspace) return;
      const current = ++reading;
      const source = workspace;
      try {
        const data = await source.ledger.context();
        if (active && !reloadRequired && current === reading) {
          if (
            observedGeneration &&
            data?.settings.generation !== observedGeneration
          ) {
            fail(new LedgerError('reload_required', true));
            reloadRequired = true;
            unsubscribe?.();
            source.ledger.close();
            return;
          }
          observedGeneration = data?.settings.generation;
          const issue = reconciliationIssue;
          setStatus((previous) => {
            if (previous.kind === 'open' && previous.workspace === source) {
              const before = previous.data?.settings;
              const next = data?.settings;
              if (
                previous.issue === issue &&
                before?.generation === next?.generation &&
                before?.ledgerRevision === next?.ledgerRevision
              )
                return previous;
            }
            return { kind: 'open', workspace: source, data, issue };
          });
        }
      } catch (error) {
        if (current === reading) fail(error);
      }
    }

    async function reconcileAndRefresh() {
      if (!active || reloadRequired || !workspace || reconciling) return;
      reconciling = true;
      try {
        await workspace.reconcileOnOpen?.(() => active && !reloadRequired);
        reconciliationIssue = undefined;
      } catch (error) {
        reconciliationIssue = error;
      } finally {
        reconciling = false;
      }
      await refresh();
    }

    void (async () => {
      try {
        const create = await (factory ??
          import('@/app/local-workspace').then(
            (module) => module.createWorkspace,
          ));
        if (!active) return;
        workspace = create(() => {
          fail(new LedgerError('reload_required', true));
          reloadRequired = true;
          unsubscribe?.();
        });
        opening = workspace.ledger.open();
        await opening;
        if (!active || reloadRequired) return;
        refreshRef.current = refresh;
        retryRef.current = () =>
          reconciliationIssue ? reconcileAndRefresh() : refresh();
        await reconcileAndRefresh();
        if (!active || reloadRequired) return;
        unsubscribe = workspace.observe(() => void refresh());
        window.addEventListener('focus', refresh);
      } catch (error) {
        fail(error);
      }
    })();

    return () => {
      active = false;
      refreshRef.current = async () => {};
      retryRef.current = async () => {};
      unsubscribe?.();
      window.removeEventListener('focus', refresh);
      const port = workspace?.ledger;
      if (opening)
        void opening.then(
          () => port?.close(),
          () => port?.close(),
        );
      else port?.close();
    };
  }, [attempt, factory]);

  return (
    <WorkspaceContext
      value={{
        status,
        retry() {
          if (status.kind === 'open') {
            void retryRef.current();
            return;
          }
          setStatus({ kind: 'loading' });
          setAttempt((previous) => previous + 1);
        },
        refresh: () => refreshRef.current(),
      }}
    >
      {children}
    </WorkspaceContext>
  );
}
