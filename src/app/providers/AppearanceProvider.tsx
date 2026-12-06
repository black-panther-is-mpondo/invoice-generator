import { useLayoutEffect, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';

import {
  canRetryRequest,
  ledgerMessage,
  workspaceCommand,
} from '@/application/workspace';
import type { LedgerPort } from '@/application/ledger';
import {
  readPreference,
  writePreference,
} from '@/shared/interface-preferences';
import { useWorkspace } from './ledger-context';
import { AppearanceContext, parseAppearance } from './appearance-context';
import type { Appearance } from './appearance-context';

type Request = Parameters<LedgerPort['updateAppearance']>[0];

export function AppearanceProvider({ children }: PropsWithChildren) {
  const { status, refresh } = useWorkspace();
  const data = status.kind === 'open' ? status.data : undefined;
  const [interfaceAppearance, setInterfaceAppearance] = useState(() =>
    parseAppearance(readPreference('appearance')),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<Request>();
  const busyRef = useRef(false);
  const appearance = data?.settings.appearance ?? interfaceAppearance;

  useLayoutEffect(() => {
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      document.documentElement.dataset.theme =
        appearance === 'system'
          ? scheme?.matches
            ? 'dark'
            : 'light'
          : appearance;
    };
    applyTheme();
    if (appearance === 'system') {
      scheme?.addEventListener('change', applyTheme);
      return () => scheme?.removeEventListener('change', applyTheme);
    }
  }, [appearance]);

  const savedAppearance = data?.settings.appearance;
  useLayoutEffect(() => {
    if (savedAppearance) writePreference('appearance', savedAppearance);
  }, [savedAppearance]);

  async function save(request: Request) {
    if (
      status.kind !== 'open' ||
      status.issue ||
      !status.data ||
      busyRef.current
    )
      return;
    busyRef.current = true;
    setPending(true);
    setError('');
    try {
      await status.workspace.ledger.updateAppearance(request);
      setRetry(undefined);
    } catch (failure) {
      setError(ledgerMessage(failure));
      setRetry(canRetryRequest(failure) ? request : undefined);
    } finally {
      await refresh();
      busyRef.current = false;
      setPending(false);
    }
  }

  function updateAppearance(preference: Appearance) {
    if (status.kind !== 'open' || status.issue || busyRef.current || retry)
      return;
    if (status.data) {
      void save({
        ...workspaceCommand(status.data),
        expectedRevision: status.data.settings.revision,
        appearance: preference,
      });
    } else {
      setInterfaceAppearance(preference);
      writePreference('appearance', preference);
    }
  }

  return (
    <AppearanceContext
      value={{
        appearance,
        setAppearance: updateAppearance,
        disabled:
          status.kind !== 'open' ||
          Boolean(status.issue) ||
          pending ||
          Boolean(retry),
        error,
        retry: retry ? () => void save(retry) : undefined,
      }}
    >
      {children}
    </AppearanceContext>
  );
}
